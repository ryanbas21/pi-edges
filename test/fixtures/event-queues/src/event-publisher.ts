import type { OrderCreated } from "./order-service.js";

export const publishOrderCreated = (
  bus: { publish(topic: string, payload: unknown): Promise<void> },
  event: OrderCreated,
) => bus.publish("orders.created", event);
