// / (rewritten here by vercel.json): what this endpoint is, as plain text.
import { readConfig } from "../lib/config.js";
import { createHomeHandler } from "../lib/handler.js";

export default {
  fetch: createHomeHandler(readConfig(process.env)),
};
