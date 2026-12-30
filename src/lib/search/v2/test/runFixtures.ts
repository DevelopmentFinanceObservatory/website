/**
 * What the run tests share: a check of a value against one of the contract's
 * schemas, and the first `ask` and `edit` the generated answers offer.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import type { AnswerRequest, Edit } from '../types.ts';
import { generatedAnswers } from './fixtureTypes.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const contract = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'runtime-openapi.strict.json'), 'utf8'),
) as unknown;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(contract as object, 'contract');

/** Assert `value` fits the contract's schema `name`. */
export const assertSchema = (name: string, value: unknown) => {
    const validate = ajv.getSchema(`contract#/components/schemas/${name}`);
    assert.ok(validate, `the contract has no schema ${name}`);
    const valid = validate(value);
    assert.ok(
        valid,
        `${name}: ${(validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join('; ')}`,
    );
};

/** The first `key` member anywhere in every generated answer. */
const firstMember = (key: string): unknown => {
    const walk = (value: unknown): unknown => {
        if (Array.isArray(value)) {
            for (const item of value) {
                const found = walk(item);
                if (found !== undefined) return found;
            }
        } else if (typeof value === 'object' && value !== null) {
            for (const [member, child] of Object.entries(value)) {
                if (member === key) return child;
                const found = walk(child);
                if (found !== undefined) return found;
            }
        }
        return undefined;
    };
    return walk(Object.values(generatedAnswers));
};

export const fixtureAsk = (): AnswerRequest => {
    const ask = firstMember('ask');
    assert.ok(ask, 'no generated answer offers an ask');
    return ask as AnswerRequest;
};

export const fixtureEdit = (): Edit => {
    const edit = firstMember('edit');
    assert.ok(edit, 'no generated answer offers an edit');
    return edit as Edit;
};
