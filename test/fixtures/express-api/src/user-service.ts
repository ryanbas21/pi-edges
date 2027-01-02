export interface UserRepository {
  list(): Promise<ReadonlyArray<{ name: string }>>;
}

export const listUsers = async (repository: UserRepository) => {
  const response = await fetch("/users");
  return repository.list().then((users) => [response.status, ...users]);
};

export const formatUser = (user: { name: string }) => user.name.trim();
