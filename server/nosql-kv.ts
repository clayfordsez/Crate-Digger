import { NoSQL, NoSQLEnum, NoSQLItem, NoSQLMarshall } from '@zcatalyst/nosql';
import type { Kv, KvItem, QueryOptions } from './kv';

type Table = ReturnType<NoSQL['table']>;
type ReadResponse = Awaited<ReturnType<Table['fetchItem']>>;

/**
 * Rows of a read. Catalyst omits the `get` array when nothing matched, and the SDK's
 * getResponseData() then throws "Invalid NoSQL response for read operation".
 */
function readRows(res: ReadResponse) {
  return (res as unknown as { get?: unknown[] }).get ? res.getResponseData() : [];
}
type Condition = Parameters<Table['queryTable']>[0]['key_condition'];

const { NoSQLOperator, NoSQLConditionGroupOperator } = NoSQLEnum;

/**
 * Catalyst NoSQL implementation of {@link Kv}.
 *
 * Expects one table with partition key `pk` (String) and sort key `sk` (String).
 * Values are stored as a JSON string attribute `json`, so no other schema is needed.
 *
 * Writes use delete-then-insert so they behave as an upsert regardless of whether
 * Catalyst's insert rejects or overwrites existing keys. That's fine for a single user.
 * `GET /server/api/health/deep` exercises every method against the real table.
 */
export class NoSqlKv implements Kv {
  private readonly table: Table;

  constructor(app: unknown, tableIdOrName: string) {
    this.table = new NoSQL(app).table(tableIdOrName);
  }

  private keys(pk: string, sk: string) {
    return new NoSQLItem().addString('pk', pk).addString('sk', sk);
  }

  async get(pk: string, sk: string) {
    const res = await this.table.fetchItem({ keys: [this.keys(pk, sk)], consistent_read: true });
    const item = readRows(res)[0]?.item;
    return item?.getString('json') ?? null;
  }

  async put(pk: string, sk: string, json: string) {
    await this.delete(pk, sk);
    await this.table.insertItems({
      item: new NoSQLItem().addString('pk', pk).addString('sk', sk).addString('json', json),
    });
  }

  async delete(pk: string, sk: string) {
    try {
      await this.table.deleteItems({ keys: this.keys(pk, sk) });
    } catch (e) {
      // Deleting a missing item is not an error for us.
      if (!/not.?found|does not exist|no.?item/i.test(String((e as Error)?.message))) throw e;
    }
  }

  async query(pk: string, opts: QueryOptions = {}) {
    const group: Condition[] = [
      { attribute: 'pk', operator: NoSQLOperator.EQUALS, value: NoSQLMarshall.makeString(pk) },
    ];
    if (opts.prefix) {
      group.push({ attribute: 'sk', operator: NoSQLOperator.BEGINS_WITH, value: NoSQLMarshall.makeString(opts.prefix) });
    } else if (opts.before) {
      group.push({ attribute: 'sk', operator: NoSQLOperator.LESS_THAN, value: NoSQLMarshall.makeString(opts.before) });
    }
    const key_condition: Condition =
      group.length === 1 ? group[0] : { group_operator: NoSQLConditionGroupOperator.AND, group };

    const out: KvItem[] = [];
    let start_key: NoSQLItem | undefined;
    // Page through results until the limit (or the end of the partition) is reached.
    for (let page = 0; page < 200; page++) {
      const res = await this.table.queryTable({
        key_condition,
        forward_scan: !opts.desc,
        limit: Math.min(100, opts.limit ? opts.limit - out.length : 100),
        start_key,
        consistent_read: true,
      });
      for (const d of readRows(res)) {
        const it = d.item;
        if (!it) continue;
        const sk = it.getString('sk') ?? '';
        if (opts.prefix && opts.before && !(sk < opts.before)) continue;
        out.push({ pk, sk, json: it.getString('json') ?? 'null' });
      }
      start_key = res.start_key;
      if (!start_key || (opts.limit && out.length >= opts.limit)) break;
    }
    return opts.limit ? out.slice(0, opts.limit) : out;
  }
}
