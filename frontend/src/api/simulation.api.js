import { apiClient } from './client';

export const simulationApi = {
  simulate: (data, idempotencyKey) =>
    apiClient('/admin/payments/simulate', {
      body: data,
      ...(idempotencyKey ? { headers: { 'X-Idempotency-Key': idempotencyKey } } : {}),
    }),

  createS2S: async (data, { appKey, appSecret, idempotencyKey }) => {
    const baseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
    const headers = {
      'Content-Type': 'application/json',
      'X-App-Key': appKey,
      'X-App-Secret': appSecret,
    };
    if (idempotencyKey) {
      headers['X-Idempotency-Key'] = idempotencyKey;
    }

    const response = await fetch(`${baseUrl}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(data),
    });

    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const msg = json?.error?.message || json?.message || `Request failed with status ${response.status}`;
      const err = new Error(msg);
      err.status = response.status;
      err.data = json;
      throw err;
    }
    return json;
  },

  getCheckoutStatus: async (paymentId) => {
    const response = await fetch(`/checkout/${paymentId}/status`);
    return response.json();
  },
};
