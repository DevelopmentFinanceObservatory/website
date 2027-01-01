import { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { DriverOptions } from '@google-cloud/cloud-sql-connector';
import {
    buildRuntimePool,
    getCloudSqlRuntimeStream,
    setCloudSqlRuntimeStream,
} from '../connection.ts';

/**
 * `pg` defaults to `localhost:5432` when the pool config has no host or port, so an unconnected
 * `net.Socket` would dial this machine's Postgres instead of proving the factory was used. This
 * socket fails on `connect()` without touching the network.
 */
class FakeCloudSqlSocket extends EventEmitter {
    writable = true;

    setNoDelay(): this {
        return this;
    }

    setKeepAlive(): this {
        return this;
    }

    connect(): this {
        queueMicrotask(() =>
            this.emit('error', new Error('fake Cloud SQL socket: no real connection')),
        );
        return this;
    }

    write(_chunk: unknown, callback?: (error?: Error) => void): boolean {
        callback?.();
        return true;
    }

    end(): this {
        return this;
    }

    destroy(): this {
        return this;
    }

    ref(): this {
        return this;
    }

    unref(): this {
        return this;
    }
}

/**
 * The tests run in file order. The case with nothing registered comes first, so neither case
 * depends on resetting globalThis.
 */
test('getCloudSqlRuntimeStream throws a clear error before anything is registered', () => {
    assert.throws(
        () => getCloudSqlRuntimeStream(),
        /instrumentation\.ts's register\(\).+export-events\.ts's main\(\) must set it/,
    );
});

test('buildRuntimePool wires the Cloud SQL path to the registered stream factory', async (t) => {
    let callCount = 0;
    const fakeStream: DriverOptions['stream'] = () => {
        callCount += 1;
        return new FakeCloudSqlSocket() as unknown as Socket;
    };

    setCloudSqlRuntimeStream(fakeStream);

    const pool = buildRuntimePool({
        WEBSITE_DB_INSTANCE_CONNECTION_NAME: 'project:region:instance',
        WEBSITE_DB_USER: 'runtime-sa@project.iam',
        WEBSITE_DB_NAME: 'website',
    });
    t.after(() => pool.end());

    await assert.rejects(() => pool.connect());
    assert.equal(callCount, 1);
});
