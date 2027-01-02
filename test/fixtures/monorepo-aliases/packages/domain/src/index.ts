import { insertUser } from "@acme/data/database";
export const createUser = () => insertUser();
export const normalizeName = (value: string) => value.trim().toLowerCase();
