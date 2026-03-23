import { buildApp } from "./app.js";
import { env } from "./config/env.js";

const start = async () => {
  const app = await buildApp();
  await app.listen({ host: "0.0.0.0", port: env.PORT });
};

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
