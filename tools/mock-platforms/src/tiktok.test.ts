// TikTok mock write routes: state changes show up in adgroup/get/; DELETE and bad input are rejected.
import { beforeEach, describe, expect, it } from 'vitest';
import { handleTikTok, MOCK_ADVERTISER, resetTikTok } from './tiktok.js';

const P = '/open_api/v1.3/';
const token = { 'access-token': 't' };
const get = () => {
  const r = handleTikTok(new URL(`http://x${P}adgroup/get/?advertiser_id=${MOCK_ADVERTISER}&page=1&page_size=100`), token)!;
  return (r.body as { data: { list: Array<Record<string, unknown>> } }).data.list;
};
const post = (path: string, body: Record<string, unknown>, headers: Record<string, string> = token) => handleTikTok(new URL(`http://x${P}${path}`), headers, 'POST', body)!;
const code = (r: { body: unknown }) => (r.body as { code: number }).code;
const good = () => get().find((g) => g.adgroup_id === '1800000000000011')!;

beforeEach(() => resetTikTok());

describe('tiktok mock writes', () => {
  it('GET exposes operation_status, budget_mode and modify_time', () => {
    expect(good()).toMatchObject({ operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_DAY', budget: '1000.00' });
    expect(typeof good().modify_time).toBe('string');
  });

  it('adgroup/update/ changes the budget and modify_time (UTC stamp)', () => {
    const before = good().modify_time;
    expect(code(post('adgroup/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_id: '1800000000000011', budget: 1200 }))).toBe(0);
    expect(good().budget).toBe('1200.00');
    expect(good().modify_time).not.toBe(before);
    expect(String(good().modify_time)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(get().find((g) => g.adgroup_id === '1800000000000012')!.budget).toBe('800.00');
  });

  it('adgroup/status/update/ DISABLE then ENABLE is reflected', () => {
    expect(code(post('adgroup/status/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_ids: ['1800000000000012'], operation_status: 'DISABLE' }))).toBe(0);
    expect(get().find((g) => g.adgroup_id === '1800000000000012')!.operation_status).toBe('DISABLE');
    expect(code(post('adgroup/status/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_ids: ['1800000000000012'], operation_status: 'ENABLE' }))).toBe(0);
    expect(get().find((g) => g.adgroup_id === '1800000000000012')!.operation_status).toBe('ENABLE');
  });

  it('DELETE is rejected (40002) and changes nothing', () => {
    const r = post('adgroup/status/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_ids: ['1800000000000012'], operation_status: 'DELETE' });
    expect(code(r)).toBe(40002);
    expect(get().find((g) => g.adgroup_id === '1800000000000012')!.operation_status).toBe('ENABLE');
  });

  it('rejects a missing token, an unknown advertiser, an unknown ad group and a bad budget', () => {
    expect(code(post('adgroup/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_id: '1800000000000011', budget: 5 }, {}))).toBe(40001);
    expect(code(post('adgroup/update/', { advertiser_id: '999', adgroup_id: '1800000000000011', budget: 5 }))).toBe(40002);
    expect(code(post('adgroup/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_id: 'nope', budget: 5 }))).toBe(40002);
    expect(code(post('adgroup/update/', { advertiser_id: MOCK_ADVERTISER, adgroup_id: '1800000000000011', budget: 0 }))).toBe(40002);
    expect(good().budget).toBe('1000.00');
  });
});
