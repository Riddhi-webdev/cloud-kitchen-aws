// Tiny data layer: DynamoDB in AWS, or a local JSON file when USE_LOCAL_DB=true.
// Same functions either way, so the rest of the app never changes.
import fs from 'fs';
import path from 'path';

export type TableName = 'Users' | 'Restaurants' | 'Dishes' | 'Orders' | 'Payments';

// Partition key of each table
export const KEYS: Record<TableName, string> = {
  Users: 'userId',
  Restaurants: 'id',
  Dishes: 'dishId',
  Orders: 'orderId',
  Payments: 'paymentId',
};

export const TABLE_PREFIX = process.env.TABLE_PREFIX || 'CloudKitchen_';
const REGION = process.env.AWS_REGION || 'ap-southeast-2';
const USE_LOCAL = process.env.USE_LOCAL_DB === 'true';

export interface Store {
  get(table: TableName, key: string | number): Promise<any | undefined>;
  put(table: TableName, item: any): Promise<void>;
  scan(table: TableName): Promise<any[]>;
  remove(table: TableName, key: string | number): Promise<void>;
}

// ---------- Local JSON file store (development / demo backup) ----------
function localStore(): Store {
  const file = path.join(process.cwd(), 'data', 'local-db.json');
  const load = (): Record<string, any[]> => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  };
  const save = (d: Record<string, any[]>) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(d, null, 2));
  };
  return {
    async get(t, key) { return (load()[t] || []).find(i => i[KEYS[t]] === key); },
    async put(t, item) {
      const d = load(); const list = d[t] || [];
      const idx = list.findIndex(i => i[KEYS[t]] === item[KEYS[t]]);
      if (idx >= 0) list[idx] = item; else list.push(item);
      d[t] = list; save(d);
    },
    async scan(t) { return load()[t] || []; },
    async remove(t, key) {
      const d = load(); d[t] = (d[t] || []).filter(i => i[KEYS[t]] !== key); save(d);
    },
  };
}

// ---------- DynamoDB store ----------
async function dynamoStore(): Promise<Store> {
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, DeleteCommand } =
    await import('@aws-sdk/lib-dynamodb');
  // Credentials come from the EC2 IAM Role automatically (or ~/.aws on your laptop).
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const name = (t: TableName) => TABLE_PREFIX + t;
  return {
    async get(t, key) {
      const r = await doc.send(new GetCommand({ TableName: name(t), Key: { [KEYS[t]]: key } }));
      return r.Item;
    },
    async put(t, item) { await doc.send(new PutCommand({ TableName: name(t), Item: item })); },
    async scan(t) {
      const items: any[] = []; let startKey: any;
      do {
        const r: any = await doc.send(new ScanCommand({ TableName: name(t), ExclusiveStartKey: startKey }));
        items.push(...(r.Items || [])); startKey = r.LastEvaluatedKey;
      } while (startKey);
      return items;
    },
    async remove(t, key) {
      await doc.send(new DeleteCommand({ TableName: name(t), Key: { [KEYS[t]]: key } }));
    },
  };
}

let store: Store | null = null;
export async function getStore(): Promise<Store> {
  if (!store) store = USE_LOCAL ? localStore() : await dynamoStore();
  return store;
}
export const usingLocalDb = USE_LOCAL;
