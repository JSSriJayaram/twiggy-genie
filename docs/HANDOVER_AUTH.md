# Handover: sign-up, login, profile and tokens (24 Dec)

## Run it
1. In `.env` set `DATABASE_URL` and `TOKEN_SECRET`. The server will not start while the secret is `change-me` or shorter than 32 characters. This command writes a new one into `.env` without printing it:
   `sed -i '' "s/^TOKEN_SECRET=.*/TOKEN_SECRET=$(openssl rand -hex 32)/" .env`
   (That is the macOS form. On Linux drop the `''`.)
2. `npm install`, `npm run dev`, `npm test`.

Changing `TOKEN_SECRET` logs everyone out, because old token hashes no longer match.

## What is built
| Route | What it does |
|---|---|
| `POST /api/auth/signup` | Creates a user, returns `{token}` |
| `POST /api/auth/login` | Checks the password, returns `{token}` |
| `GET /api/me` | Returns your profile |
| `PUT /api/me` | Changes the fields you send |
| `POST /api/eval/token` | Test only: creates a fresh user, returns `{token}` |

## Files, in the order to read them
- `src/server.ts`: starts the server. `src/app.ts`: builds it (separate so tests can start their own).
- `src/auth/schemas.ts`: the Zod rules for every request body, the city list and city-centre coordinates.
- `src/auth/password.ts`: hashing and checking passwords.
- `src/auth/token.ts`: making and checking tokens.
- `src/auth/middleware.ts`: `requireAuth`.
- `src/auth/routes.ts`: the five routes.
- `src/rateLimit.ts`, `src/errors.ts`, `src/db/pool.ts`: small helpers.
- `tests/auth.test.ts`: 11 tests.

## Why it works this way
- **Passwords are hashed with scrypt.** A hash cannot be turned back into the password. scrypt is slow on purpose, so guessing is expensive. It is built into Node, so there is no extra package. Each password gets a random salt, so two equal passwords look different in the database.
- **A token is 32 random bytes.** It carries no information, so it cannot be edited to become another user.
- **Only the token's hash is stored** (HMAC-SHA256 with `TOKEN_SECRET`). Someone who reads the database cannot use what they find. A fast hash is enough here because a random token cannot be guessed.
- **Tokens expire after 7 days**, and a row with `revoked_at` set is refused.
- **The user id comes only from the token.** `/api/me` has no id in the URL, and `PUT /api/me` rejects `id` or `user_id` in the body. So one user has no way to ask for another user's data.
- **Login says "Wrong email or password" for both cases**, and takes the same time for both, so it does not show which emails are registered.
- **Queries use `$1, $2` parameters**, so input is never read as SQL.
- **Rate limits** slow down password guessing: signup and login 10 per 15 minutes, eval token 60 per minute, per IP address.

## For search, menus, cart and orders
Protect every private route with `requireAuth` and read the id from `res.locals.userId`:

```ts
router.get("/cart", requireAuth, async (req, res, next) => {
  try {
    const userId = res.locals.userId; // never req.body or req.query
    // ...
  } catch (error) {
    next(error); // Express 4 does not catch async errors by itself
  }
});
```

- Add new routers in `src/app.ts`, above the 404 handler.
- Send errors with `sendError(res, status, code, message)`.
- Use `pool` from `src/db/pool.ts`. For a transaction, use `pool.connect()` and release the client.
- The MCP server checks its bearer token with `userIdFromAuthHeader(header)` from `src/auth/token.ts`. It returns the user id or `null`.
- `lat`, `lng` and `address_text` can be `null` after a normal signup. If either coordinate is missing, use `CITY_CENTRES[city]`. Eval users already have the city centre and the address `City centre, <city>`.

## Not built yet, and known limits
- No logout route and no way to revoke a token through the API (the database column is ready).
- No password change, password reset, email change or email verification.
- Signup says when an email is already registered, so it does reveal that. Fixing it needs email verification.
- Rate limit counts are in memory: they reset on restart and are not shared between several servers.
- Behind a hosting proxy, every user can appear to have one IP address. Set Express `trust proxy` for that host when deploying.
- Changing `city` with `PUT /api/me` does not move `lat` and `lng`. Send all three together.
- Expired tokens are not deleted from the database.
- The tests use the real database. They delete the users they create.
