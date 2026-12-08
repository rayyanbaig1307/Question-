// 💬 Who you have messaged (src/lib/chat.ts fetchChatPartners, the owner 8 Dec 2026: "I should only have people in my
// DMs who I have messaged"). The server's my_chat_partners gives every id; until the server has it (or when the owner
// switches it off) the answer is null, and the Chat tab works it out from the newest messages instead.
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

function chatLibrary(answer) {
  const calls = [];
  const lib = loadLibrary('chat', {
    supabase: { rpc: async (name, args) => { calls.push([name, args]); return answer; } },
    mocks: { './media': { deleteMedia: async () => {}, mediaFiles: () => [] } },
  });
  return { lib, calls };
}

it('asks the server for this account only and gives the ids as a set (each once)', async () => {
  const { lib, calls } = chatLibrary({ data: [{ partner_id: 'bob' }, { partner_id: 'carol' }, { partner_id: 'bob' }, { partner_id: null }, {}], error: null, status: 200 });
  const ids = await lib.fetchChatPartners('alice');
  expect([...ids].sort()).toEqual(['bob', 'carol']);
  expect(calls).toEqual([['my_chat_partners', { expected_user_id: 'alice' }]]);
});

it('nobody yet: an empty set (not null – the server did answer)', async () => {
  const { lib } = chatLibrary({ data: [], error: null, status: 200 });
  expect([...(await lib.fetchChatPartners('alice'))]).toEqual([]);
});

it('a server without it (404, PGRST202, 42883) or with it switched off (42501): null, so the app falls back', async () => {
  for (const [code, status] of [['PGRST202', 404], ['42883', 404], ['42501', 403], [undefined, 404]]) {
    const { lib } = chatLibrary({ data: null, error: { code, message: 'not there' }, status });
    await expect(lib.fetchChatPartners('alice')).resolves.toBeNull();
  }
});

it('any other problem is passed on (the Chat tab then also uses the newest messages)', async () => {
  const { lib } = chatLibrary({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 });
  await expect(lib.fetchChatPartners('alice')).rejects.toMatchObject({ code: '57014' });
});
