import { enqueue } from "./queue-adapter.js";

export const onOrderCreated = (queueUrl: string, event: unknown) =>
  enqueue(queueUrl, event);
