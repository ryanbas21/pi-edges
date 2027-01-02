import { getUsers, type UserRepository } from "./routes.js";

interface Router {
  get(path: string, handler: () => unknown): void;
}

export const mountUsers = (router: Router, repository: UserRepository) =>
  router.get("/users", () => getUsers(repository));
