export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export interface UserRow {
  id: string;
  email: string;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRow | undefined>;
  insert(input: { email: string }): Promise<UserRow>;
}
