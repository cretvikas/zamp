// Deletes the local database. The next request recreates and reseeds it.
import fs from "node:fs";
import path from "node:path";

const dir = path.join(process.cwd(), "data");
for (const f of fs.readdirSync(dir)) if (f.startsWith("vendorgate.db")) fs.rmSync(path.join(dir, f));
console.log("Local database cleared.");
