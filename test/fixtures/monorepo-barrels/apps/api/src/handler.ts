import { loadUser } from "../../../../packages/data/src/index.js";
import { formatUserLabel } from "../../../../packages/domain/src/index.js";

export const getUserLabel = async (id: string) => {
  const user = await loadUser(id);
  return formatUserLabel(user);
};
