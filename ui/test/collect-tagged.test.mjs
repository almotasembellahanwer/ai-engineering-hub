import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectTagged, defaultTag, readTags, tagFor } from '../../agents/chains/collect-tagged.mjs';

const item = (id, project) => ({ id, fields: { 'System.Title': `t${id}`, 'System.TeamProject': project } });

function ado(items) {
  const calls = [];
  const request = async (url, body) => {
    calls.push({ url, body });
    if (url.includes('/wiql')) return { workItems: items.map(({ id }) => ({ id })) };
    return { value: [...items, null] };
  };
  return { calls, request };
}

test('the query asks for the tag, the project and open non-bug items', async () => {
  const { calls, request } = ado([]);
  await collectTagged({ org: 'org', project: "Bob's Gold", tag: 'ready-for-agent', request });
  const { query } = calls[0].body;
  assert.match(query, /\[System\.Tags\] CONTAINS 'ready-for-agent'/);
  assert.match(query, /\[System\.TeamProject\] = 'Bob''s Gold'/);
  assert.match(query, /\[System\.WorkItemType\] <> 'Bug'/);
  assert.match(query, /NOT IN \('Closed','Done','Removed','Resolved'\)/);
  assert.match(calls[0].url, /dev\.azure\.com\/org\//);
});

test('items from another project are dropped and titles are returned', async () => {
  const { request } = ado([item(1, "bob's gold"), item(2, 'Other')]);
  assert.deepEqual(await collectTagged({ org: 'org', project: "Bob's Gold", tag: 't', request }), [{ id: 1, title: 't1' }]);
});

test('a tag with a quote cannot break out of the query', async () => {
  const { calls, request } = ado([]);
  await collectTagged({ org: 'o', project: 'p', tag: "a' OR 1=1 --", request });
  assert.match(calls[0].body.query, /CONTAINS 'a'' OR 1=1 --'/);
});

test('the tag defaults to ready-for-agent and the local file can change or switch it off per system', async () => {
  assert.equal(defaultTag, 'ready-for-agent');
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'tags-')), 'tags.local.json');
  assert.deepEqual(await readTags(file), {});
  await writeFile(file, JSON.stringify({ Shop: ' go-agent ', Blog: '', Wiki: null }));
  const tags = await readTags(file);
  assert.equal(tagFor(tags, 'Shop'), 'go-agent');
  assert.equal(tagFor(tags, 'Blog'), null);
  assert.equal(tagFor(tags, 'Wiki'), null);
  assert.equal(tagFor(tags, 'Other'), 'ready-for-agent');
});

test('a broken tag file falls back to the defaults', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'tags-')), 'tags.local.json');
  await writeFile(file, '[1,2');
  assert.deepEqual(await readTags(file), {});
  await writeFile(file, '[]');
  assert.deepEqual(await readTags(file), {});
});
