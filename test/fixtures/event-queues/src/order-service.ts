import { publishOrderCreated } from "./event-publisher.js";

export interface OrderCreated {
  orderId: string;
  customerId: string;
}

export const createOrderEvent = (orderId: string, customerId: string): OrderCreated => ({
  orderId,
  customerId,
});

export const placeOrder = async (
  bus: { publish(topic: string, payload: unknown): Promise<void> },
  orderId: string,
  customerId: string,
) => publishOrderCreated(bus, createOrderEvent(orderId, customerId));
