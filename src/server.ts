import { createApp } from "./app.js";
import { tokenSecret } from "./auth/token.js";

tokenSecret(); // stop at startup, not at the first login, if the secret is missing

const port = Number(process.env.PORT ?? 3000);

createApp().listen(port, () => {
  console.log(`Twiggy server listening on http://localhost:${port}`);
});
