import { createUserService } from "./user-service.js";

export interface UserDependencies {
  users: {
    findByEmail(email: string): Promise<{ id: string } | undefined>;
    insert(input: { email: string }): Promise<{ id: string }>;
  };
  transaction<T>(work: () => Promise<T>): Promise<T>;
}

export const createHandler = (deps: UserDependencies) => {
  const service = createUserService(deps);
  return async (rawEmail: string) => service.register(rawEmail);
};
