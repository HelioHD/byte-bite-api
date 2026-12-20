# byte-bite-api

[Read in English](README.md)

API de admin do [Byte Bite](https://github.com/HelioHD/byte-bite), meu site de reviews de restaurantes. Uso pra
escrever review pelo celular em vez de editar o arquivo de dados na mão. Os reviews ficam no Postgres. O site
público nunca chama esta API: ele lê um `reviews.json` estático que a API gera no `POST /export`. Se a API cair,
o site continua no ar.

Status: fase 2 do roadmap (API + Postgres local). Deploy na Oracle Cloud com Terraform, commit do `reviews.json`
no repo do site e a interface de admin no celular ficam pras próximas fases.

```
admin (passkey) ──HTTPS──> byte-bite-api (Fastify) ──> Postgres
                                  │
                                  └── POST /export ──> reviews.json ──> site byte-bite (build estático)
```

## Rodando localmente

Requisitos: Node 22.9+ e Docker (pro Postgres) ou qualquer Postgres 15+ acessível.

```bash
npm install
cp .env.example .env          # preencha POSTGRES_PASSWORD, DATABASE_URL e ADMIN_SETUP_TOKEN
docker compose up -d postgres # Postgres só em 127.0.0.1:5432
npm run migrate               # aplica as migrations SQL
npm run seed                  # importa ../byte-bite/src/data/reviews.json (não roda duas vezes)
npm run dev                   # API em http://127.0.0.1:3000
```

Stack completa em containers (API + Postgres):

```bash
docker compose up -d --build
docker compose exec api node dist/cli/seed.js
```

O compose monta `../byte-bite/src/data` (dá pra trocar com `BYTE_BITE_DATA_DIR`) em `/app/export`. Assim o seed
lê o `reviews.json` do site e o `POST /export` grava de volta no mesmo lugar. Use uma `POSTGRES_PASSWORD` sem
caracteres especiais de URL, porque ela entra na `DATABASE_URL`.

### Testes

```bash
npm test          # vitest
npm run typecheck
```

Os testes rodam contra um Postgres de verdade. Sem configuração nenhuma, eles sobem o
[PGlite](https://pglite.dev) (Postgres compilado pra WebAssembly) dentro do processo e expõem pelo protocolo do
Postgres. Assim o mesmo driver `pg` e o mesmo SQL são exercitados sem Docker. Pra rodar contra um servidor real,
defina `TEST_DATABASE_URL` com uma URL de superusuário (cada arquivo de teste cria e apaga o próprio banco):

```bash
TEST_DATABASE_URL=postgres://bytebite:segredo@127.0.0.1:5432/postgres npm test
```

A cerimônia de passkey é testada de ponta a ponta com um autenticador em software
(`test/support/softAuthenticator.ts`), que gera credenciais P-256 reais, atestação `none` e asserções
assinadas. Login de verdade num navegador com dispositivo real continua sendo teste manual.

## Endpoints

Todo corpo de requisição é validado com zod. Campo desconhecido é rejeitado. Rotas de admin exigem o cookie de sessão.

| Método | Caminho | Auth | Descrição |
|---|---|---|---|
| GET | `/health` | público | Liveness e ping no banco |
| POST | `/auth/register/options` | setup token | Opções de registro WebAuthn. Só funciona enquanto não existe passkey |
| POST | `/auth/register/verify` | setup token | Verifica a atestação e grava a passkey. Depois disso o registro fecha de vez |
| POST | `/auth/login/options` | público | Opções de autenticação WebAuthn (credencial descobrível, verificação do usuário obrigatória) |
| POST | `/auth/login/verify` | público | Verifica a asserção e define o cookie de sessão |
| POST | `/auth/logout` | cookie | Apaga a sessão no servidor e limpa o cookie |
| GET | `/auth/session` | público | `{ "authenticated": boolean }` |
| GET | `/reviews` | admin | Todos os registros na ordem do site |
| POST | `/reviews` | admin | Cria um registro. `id` é opcional (usa o slug do nome) |
| PUT | `/reviews/:id` | admin | Substitui um registro |
| DELETE | `/reviews/:id` | admin | Apaga um registro |
| POST | `/photos` | admin | `multipart/form-data` com um arquivo. Devolve `{ key, url, contentType, bytes }` |
| GET | `/photos/:key` | público | Serve uma foto salva (só no storage local) |
| POST | `/export` | admin | Regera o `reviews.json` em `EXPORT_PATH` |

Um review tem o mesmo formato que o site consome. `status` é `visited` (exige `rating` de 0 a 5 com uma casa
decimal e `review`) ou `wishlist` (não tem nenhum dos dois). `googleMapsUrl` e `wazeUrl` são opcionais na
entrada. Se faltarem, a API monta a partir das coordenadas. Toda URL precisa ser `https://`, ou um caminho do
próprio site no caso de imagem.

### Bootstrap do admin

1. Gere um token: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` e coloque em
   `ADMIN_SETUP_TOKEN`.
2. Pela interface de admin (servida em `WEBAUTHN_ORIGIN`), chame `/auth/register/options` com
   `{ "setupToken": "…" }`, passe o resultado pro `navigator.credentials.create()` (por exemplo via
   `@simplewebauthn/browser`) e mande a resposta pro `/auth/register/verify` junto com o token.
3. Remova o `ADMIN_SETUP_TOKEN`. O registro já está fechado porque existe uma credencial, e sem token ele fica
   desativado de vez.

## Modelo de segurança

**Ativos:** os dados dos reviews, a capacidade de publicar no site público (via `reviews.json`) e o disco do
servidor (upload de foto).

**Atores:** um admin. Todo o resto é anônimo. Não existem contas de usuário, então não tem cadastro, reset de
senha nem enumeração de contas pra atacar.

**Superfície de autenticação**
- Só passkey, sem senha. Verificação do usuário obrigatória (biometria ou PIN do aparelho), origin e RP ID
  conferidos, e o contador de assinatura fica salvo, então um autenticador clonado com contador voltando pra trás
  é rejeitado.
- O registro é um bootstrap de uso único. Exige um setup token de 32+ caracteres (comparado em tempo constante) e
  só funciona com a tabela de credenciais vazia. O insert final roda sob advisory lock, então duas cerimônias
  concorrentes não conseguem registrar as duas.
- Os challenges ficam no servidor, expiram em 5 minutos e são apagados quando usados, então resposta repetida
  falha. O navegador guarda só um id opaco do challenge, num cookie `__Host-` `HttpOnly; Secure; SameSite=Strict`.
- A sessão usa um token aleatório de 256 bits num cookie `__Host-` `HttpOnly; Secure; SameSite=Strict`. O banco
  guarda só o hash SHA-256, então um vazamento do banco não dá sessão utilizável. O TTL é absoluto (60 minutos por
  padrão) e o logout apaga a sessão no servidor.
- As rotas de auth são limitadas a 10 requisições por minuto por IP, o resto a 300. Atrás do Caddy, use
  `TRUST_PROXY=true` pra valer o IP real do cliente.
- CSRF: `SameSite=Strict`, e requisição que altera estado com um `Origin` diferente de `WEBAUTHN_ORIGIN` leva 403.
  Só corpos JSON e multipart são aceitos.

**Upload de arquivo**
- O tipo vem só dos magic bytes (JPEG, PNG, WebP). Nome de arquivo e `Content-Type` do cliente são ignorados,
  então SVG, HTML e arquivo com extensão falsa levam 415.
- O limite de tamanho é aplicado durante o streaming (`PHOTO_MAX_BYTES`, 413). Um arquivo por requisição, sem
  campos extras.
- O nome do arquivo é um UUID aleatório gerado pelo servidor. A rota que serve as fotos só aceita chaves nesse
  padrão exato, então nenhuma entrada do usuário chega num caminho do sistema de arquivos.
- As fotos são servidas com `Content-Type` fixo, `nosniff` e uma CSP com sandbox.
- O storage fica atrás da interface `PhotoStorage` (`save(data, type)`), então a fase 3 troca o diretório local
  pelo Object Storage da OCI.

**Dados e infraestrutura**
- Todo SQL é parametrizado. As constraints no banco espelham as regras do zod (coerência status/rating, ids em
  slug, faixa das coordenadas).
- Toda URL de um review precisa ser `https:`, o que impede link `javascript:` de chegar no site público.
- Containers: a API roda como o usuário não-root `node`, com filesystem raiz read-only, `no-new-privileges` e
  todas as capabilities removidas. O Postgres só é publicado em `127.0.0.1` e, em produção, fica só na rede do Docker.

**Lacunas conhecidas:** os metadados EXIF das fotos ainda não são removidos (foto de celular pode levar GPS e dados
do aparelho). O rate limit é em memória, o que basta pra uma instância só. Não existe passkey reserva, então perder
o aparelho significa refazer o bootstrap apagando a credencial no banco na mão.

## Por que essa arquitetura

| Escolha | Por quê | Alternativas |
|---|---|---|
| **Fastify** | Pequeno, rápido, bons tipos em TypeScript, encapsulamento de plugins que faz "toda rota deste plugin exige admin" virar um hook só, e plugins oficiais pra cookie, multipart e rate limit | Express (tipagem mais fraca, mais código de cola), Nest (framework demais pra um admin só) |
| **pg** | O driver padrão do Postgres. SQL parametrizado e puro deixa o schema visível e fácil de revisar | Um ORM, que seria mais uma camada pra aprender e auditar por causa de uma tabela |
| **zod** | Um schema só dá validação em runtime e tipos TS. Objetos estritos rejeitam campo desconhecido e unions discriminadas expressam as regras visited/wishlist | JSON Schema mais tipos escritos à parte |
| **@simplewebauthn/server** | Implementação WebAuthn focada e bem mantida (atestação, asserção, contadores) que não tenta controlar sessão nem storage | Escrever verificação CBOR/COSE na mão, fácil demais de errar |
| **@fastify/cookie, @fastify/multipart, @fastify/rate-limit** | Plugins oficiais do Fastify. O multipart aplica limites de tamanho e de partes durante o streaming | Parsing feito na mão |
| **Runner de migration próprio** (`src/migrate.ts`, ~30 linhas) | Arquivos `.sql` puros aplicados em ordem numa transação só, sob advisory lock, sem dependência extra. Basta pra um app de uma tabela | node-pg-migrate ou Knex, que trazem mais do que o projeto precisa |
| **Sessões no Postgres** | Logout e expiração valem no servidor, e o banco guarda só hashes. Nenhum serviço extra | JWT (difícil de revogar), Redis (mais um container) |
| **Vitest + PGlite** | Testes contra um Postgres de verdade sem Docker, e o `TEST_DATABASE_URL` troca pra um servidor real | pg-mem (um emulador, não é Postgres) |
| **tsx** | Roda TypeScript direto no dev e nos scripts de CLI | ts-node |
| **`reviews.json` estático pro site público** | O site é um build estático e continua funcionando se a API cair | O site chamar a API em runtime |
| **node:24-alpine, postgres:19-alpine** | Imagens oficiais multi-arch, então o mesmo Dockerfile builda em x86 e na Ampere A1 (arm64) | |

Custo: tudo aqui é gratuito e open source. Os alvos de deploy (Oracle Always Free, DuckDNS, Let's Encrypt, GHCR,
Vercel) são free tier.
