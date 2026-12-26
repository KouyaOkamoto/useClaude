// Spring Boot の API を呼ぶ関数。失敗したら、API が返した message を持つ Error を投げる
const API = import.meta.env.BASE_URL + 'api/';

async function call(path, body) {
  const response = await fetch(API + path, body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message ?? `通信に失敗しました（${response.status}）`);
  }
  return response.json();
}

export const getSea = () => call('sea');
export const drawCapsules = (count) => call('draws', { count });
export const getAllowance = () => call('allowance', {});
