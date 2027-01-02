export interface User { id: string; name: string }
export const formatUserLabel = (user: User) => user.name.trim();
