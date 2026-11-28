// Run ONCE:  npx tsx scripts/setup-aws.ts
// Creates the 5 DynamoDB tables (on-demand = pay per request) and loads sample data.
import { DynamoDBClient, CreateTableCommand, ListTablesCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { KEYS, TABLE_PREFIX, TableName, getStore } from '../server/db';
import { seedAll } from '../server/seed';

const region = process.env.AWS_REGION || 'ap-southeast-2';
const client = new DynamoDBClient({ region });

async function main() {
  console.log(`Region: ${region}`);
  const existing = (await client.send(new ListTablesCommand({}))).TableNames || [];
  for (const t of Object.keys(KEYS) as TableName[]) {
    const name = TABLE_PREFIX + t;
    if (existing.includes(name)) { console.log(`✔ ${name} already exists`); continue; }
    const numeric = t === 'Restaurants' || t === 'Orders';
    await client.send(new CreateTableCommand({
      TableName: name,
      BillingMode: 'PAY_PER_REQUEST', // no capacity to over-provision
      AttributeDefinitions: [{ AttributeName: KEYS[t], AttributeType: numeric ? 'N' : 'S' }],
      KeySchema: [{ AttributeName: KEYS[t], KeyType: 'HASH' }],
    }));
    await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName: name });
    console.log(`✔ Created ${name}`);
  }
  await seedAll(await getStore());
  console.log('\nDone. Demo logins (password Demo@123): admin@kitchen.com, restaurant@kitchen.com, delivery@kitchen.com, customer@kitchen.com');
}
main().catch(e => { console.error(e); process.exit(1); });
