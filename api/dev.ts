import app from "./index";

const port = Number(process.env.API_PORT || 3001);

if (!process.env.INFERENCE_API_URL) {
  process.env.INFERENCE_API_URL = "http://127.0.0.1:8001";
}

console.log(`[API] Bun + Hono Dental Segmenter API listening on http://localhost:${port}`);
console.log(`[API] INFERENCE_API_URL = ${process.env.INFERENCE_API_URL}`);

export default {
  port,
  fetch: app.fetch,
};
