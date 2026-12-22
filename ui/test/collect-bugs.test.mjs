import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectBugs } from '../../agents/chains/collect-bugs.mjs';

const item = (id, project) => ({ id, fields: { 'System.Title': 't', 'System.State': 'Active', 'System.TeamProject': project } });

function ado(items) {
  const calls = [];
  const request = async (url, body) => {
    calls.push({ url, body });
    if (url.includes('/wiql')) return { workItems: items.map(({ id }) => ({ id })) };
    if (url.includes('/workitems?')) return { value: [...items, null] };
    return { value: [] };
  };
  return { calls, request };
}

const query = { org: 'org', project: "Bob's Gold", repo: 'r', state: 'no-such-folder' };

test('C1: the assigned-bug query asks only for the system project', async () => {
  const { calls, request } = ado([]);
  await collectBugs({ ...query, request });
  assert.match(calls[0].body.query, /\[System\.TeamProject\] = 'Bob''s Gold'/);
});

test('C1 and G8: bugs from another project are dropped, picked or assigned', async () => {
  for (const pick of [[], [1, 2, 3]]) {
    const { calls, request } = ado([item(1, "bob's gold"), item(2, 'Other')]);
    const bugs = await collectBugs({ ...query, pick, request });
    assert.deepEqual(bugs.map((bug) => bug.id), [1]);
    assert.equal(calls.some((call) => call.url.includes('bug/2')), false);
  }
});
