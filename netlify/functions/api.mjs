import { getStore } from "@netlify/blobs";
import { makeApi } from "../../lib/core.mjs";

export default async (req) => {
  const store = getStore({ name: "christmas-name-hat", consistency: "strong" });
  const ADMIN_PIN = globalThis.Netlify?.env?.get("ADMIN_PIN") ?? process.env.ADMIN_PIN;
  return makeApi(store, { ADMIN_PIN }).handle(req);
};

export const config = { path: "/api/*" };
