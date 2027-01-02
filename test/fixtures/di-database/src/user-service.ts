import { normalizeEmail } from "./user-repository.js";

export interface UserPorts {
  users: {
    findByEmail(email: string): Promise<{ id: string } | undefined>;
    insert(input: { email: string }): Promise<{ id: string }>;
  };
  transaction<T>(work: () => Promise<T>): Promise<T>;
}

export const createUserService = (ports: UserPorts) => ({
  register: (rawEmail: string) => ports.transaction(async () => {
    const email = normalizeEmail(rawEmail);
    const existing = await ports.users.findByEmail(email);
    if (existing) return existing;
    return ports.users.insert({ email });
  }),
});
