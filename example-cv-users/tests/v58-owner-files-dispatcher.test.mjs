import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const directory = new URL('../supabase/candidates/v58-owner-files/', import.meta.url);
const read = (name) => readFileSync(new URL(name, directory), 'utf8');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const functionBody = (sql, delimiter) => sql.split(delimiter)[1];

test('production file dispatcher retains the verified V58 definition around exactly five new cases', () => {
  const prior = read('dispatcher-v58.rollback.sql');
  const installed = read('dispatcher-file-cases.sql');
  assert.equal(digest(functionBody(prior, '$function$')),
    '42dca737376b8494fa3a8d4e49d98aae1538eb31520e649ea6c0a6077c365267');
  const fileCases = installed.indexOf("   WHEN 'owner_file_catalog'");
  const fallback = installed.indexOf('   ELSE RAISE insufficient_privilege;', fileCases);
  assert.ok(fileCases >= 0 && fallback > fileCases);
  assert.deepEqual([...installed.slice(fileCases, fallback).matchAll(/WHEN '([^']+)'/g)].map((match) => match[1]),
    ['owner_file_catalog', 'owner_file_reference', 'owner_upload_admission',
      'owner_fixed_asset', 'owner_internal_r2_receipt']);
  const withoutFiles = installed.slice(0, fileCases) + installed.slice(fallback);
  assert.equal(withoutFiles.slice(withoutFiles.indexOf('CREATE OR REPLACE FUNCTION')),
    prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION')));
  assert.equal(digest(functionBody(installed, '$function$')),
    '73f6efd7a7168c0aa277c1966d5d5c51d7f056061bd3d781512d524b8cf41744');
});

test('isolated file definitions retain the reviewed Hosted R2 receipt and closed initial runtime', () => {
  const objects = read('file-objects.closed.sql');
  assert.equal(digest(functionBody(objects, '$receipt$')),
    '21f9e7df76e4cb6fa415103fbc29858f59b8f3ab8753d82e58729b6da78b91bc');
  assert.match(objects, /enabled boolean NOT NULL DEFAULT false/);
  assert.match(objects, /CREATE ROLE ecv_product_r2_receipt NOLOGIN NOINHERIT NOSUPERUSER/);
  assert.doesNotMatch(objects, /files-lab\.example-cv\.com|kzgopowpotnpnmzwgmvm/);
});

test('rollback closes files, retains saved records and restores the verified dispatcher', () => {
  const rollback = read('03-rollback.closed.psql');
  assert.match(rollback, /UPDATE cv_v41_files\.runtime SET enabled=false WHERE singleton AND enabled/);
  assert.match(rollback, /\\ir dispatcher-v58\.rollback\.sql/);
  assert.doesNotMatch(rollback, /\b(?:DELETE FROM|TRUNCATE|DROP SCHEMA|DROP TABLE)\b/i);
  assert.ok(rollback.indexOf('pg_advisory_xact_lock(3303,5)') < rollback.indexOf('UPDATE cv_v41_files.runtime'));
});
