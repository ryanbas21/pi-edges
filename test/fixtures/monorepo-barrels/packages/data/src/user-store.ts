export const loadUser = async (id: string) => {
  const response = await fetch("/users/" + id);
  return response.json() as Promise<{ id: string; name: string }>;
};
