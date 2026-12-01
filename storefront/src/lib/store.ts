import "server-only";
import { cache } from "react";
import { storeApi } from "./store-api";

/** The store's details, fetched once per request however many components ask. */
export const getStore = cache(() => storeApi.store());
