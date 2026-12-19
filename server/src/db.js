import mysql from "mysql2/promise";
import dotenv from "dotenv";
import { readFileSync } from "node:fs";

dotenv.config();

const ca = readFileSync(new URL("../certs/ca.pem", import.meta.url));

export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 4000),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  ssl: {
    ca,
    rejectUnauthorized: true,
  },

  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  allowPublicKeyRetrieval: true,
});

export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}
