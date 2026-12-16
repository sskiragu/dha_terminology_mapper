import oracledb from "oracledb";

let readPool = null;
let dhaPool = null;
let importPool = null;
let clientInitialized = false;

function numberEnv(name, fallback) {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) ? n : fallback;
}

function poolConfig(user, password, connectString, prefix) {
  return {
    user,
    password,
    connectString,
    poolMin: numberEnv(`${prefix}_POOL_MIN`, 1),
    poolMax: numberEnv(`${prefix}_POOL_MAX`, 4),
    poolIncrement: numberEnv(`${prefix}_POOL_INCREMENT`, 1),
    queueTimeout: numberEnv(`${prefix}_QUEUE_TIMEOUT_MS`, 30000),
  };
}

export async function initOraclePools() {
  if (!clientInitialized) {
    const libDir = process.env.ORACLE_INSTANT_CLIENT_DIR?.trim();
    if (libDir) oracledb.initOracleClient({ libDir });
    clientInitialized = true;
  }

  const connectString = process.env.ORACLE_CONNECT_STRING;
  if (!connectString) throw new Error("ORACLE_CONNECT_STRING is required.");

  if ((process.env.SOURCE_MODE || "oracle").toLowerCase() === "oracle") {
    if (!process.env.ORACLE_USER || !process.env.ORACLE_PASSWORD) {
      throw new Error("ORACLE_USER and ORACLE_PASSWORD are required for Care2000 source queries.");
    }
    readPool = await oracledb.createPool(
      poolConfig(process.env.ORACLE_USER, process.env.ORACLE_PASSWORD, connectString, "ORACLE")
    );
  }

  if (!process.env.ORACLE_DHA_USER || !process.env.ORACLE_DHA_PASSWORD) {
    throw new Error(
      "ORACLE_DHA_USER and ORACLE_DHA_PASSWORD are required for terminology search and mapping."
    );
  }
  dhaPool = await oracledb.createPool(
    poolConfig(process.env.ORACLE_DHA_USER, process.env.ORACLE_DHA_PASSWORD, connectString, "ORACLE_DHA")
  );

  if (process.env.ORACLE_IMPORT_USER && process.env.ORACLE_IMPORT_PASSWORD) {
    importPool = await oracledb.createPool(
      poolConfig(
        process.env.ORACLE_IMPORT_USER,
        process.env.ORACLE_IMPORT_PASSWORD,
        connectString,
        "ORACLE_IMPORT"
      )
    );
  } else {
    importPool = dhaPool;
    console.warn(
      "ORACLE_IMPORT_USER is not configured. Terminology import will use ORACLE_DHA_USER. " +
      "For production, use a separate least-privilege import account."
    );
  }

  console.log("Oracle pools initialized.");
}

async function withPool(pool, label, fn) {
  if (!pool) {
    const e = new Error(`${label} Oracle pool is not configured.`);
    e.status = 503;
    throw e;
  }
  let connection;
  try {
    connection = await pool.getConnection();
    return await fn(connection);
  } finally {
    if (connection) {
      try { await connection.close(); } catch {}
    }
  }
}

export function withReadConnection(fn) {
  return withPool(readPool, "Care source", fn);
}
export function withDhaConnection(fn) {
  return withPool(dhaPool, "DHA application", fn);
}
export function withImportConnection(fn) {
  return withPool(importPool, "DHA import", fn);
}

export function poolState() {
  return {
    read: Boolean(readPool),
    dha: Boolean(dhaPool),
    import: Boolean(importPool),
    separateImportAccount: Boolean(
      process.env.ORACLE_IMPORT_USER && process.env.ORACLE_IMPORT_PASSWORD
    ),
  };
}

export { oracledb };
