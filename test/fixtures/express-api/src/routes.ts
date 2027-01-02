import { listUsers, type UserRepository } from "./user-service.js";

export const getUsers = (repository: UserRepository) => listUsers(repository);
