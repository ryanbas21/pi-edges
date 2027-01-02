export const enqueue = async (queueUrl: string, payload: unknown) => {
  return fetch(queueUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
};
