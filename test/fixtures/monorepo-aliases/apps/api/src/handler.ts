import { createUser } from "@acme/domain";
import { localFormat } from "@app-local/format";
export const handle = () => createUser();
export const format = () => localFormat("Ada");
