import https from 'https';
import fs from 'fs';
import path from 'path';

// Certificates and private keys for the QKD KME (ETSI GS QKD 014 simulator) are read from
// QKD_CERT_DIR and must never be committed. The original repo shipped them in newCerts.zip.
const CERT_DIR = process.env.QKD_CERT_DIR || 'src/newCerts';
const KME_ENC_HOST = process.env.QKD_KME_ENC_HOST || 'kme-1.acct-2983.etsi-qkd-api.qukaydee.com';
const KME_DEC_HOST = process.env.QKD_KME_DEC_HOST || 'kme-2.acct-2983.etsi-qkd-api.qukaydee.com';
const certFile = (name: string) => fs.readFileSync(path.join(CERT_DIR, name));
const CA_FILE = process.env.QKD_CA_FILE || 'account-2983-server-ca-qukaydee-com.crt';

// Function to fetch keys and return them as a Promise
export function fetchKeys(number: number = 1, size: number = 128): Promise<any> {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: "localhost",
            port: 9000,
            path: `/api/v1/keys/foo-bar/enc_keys?number=${number}&size=${size}`,
            method: "GET",
            cert: fs.readFileSync("src/certs/sae-2.crt"),
            key: fs.readFileSync("src/certs/sae-2.key"),
            ca: fs.readFileSync("src/certs/ca.crt"), // optional for dev
            rejectUnauthorized: false, // allow self-signed certs
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";

            res.on("data", (chunk) => {
                data += chunk;
            });

            res.on("end", () => {
                try {
                    const parsedData = JSON.parse(data);
                    // console.log("✅ Successfully fetched keys:", parsedData);
                    resolve(parsedData);
                } catch (error) {
                    console.error("❌ Failed to parse response:", error);
                    reject(new Error(`Failed to parse response: ${error}`));
                }
            });
        });

        req.on("error", (err) => {
            console.error("❌ Error fetching keys:", err);
            reject(err);
        });

        req.end();
    });
}

export function retrieveKeys(keyId:string): Promise<any> {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: "localhost",
            port: 8000,
            path: `/api/v1/keys/bar-foo/dec_keys?key_ID=${keyId}`,
            method: "GET",
            cert: fs.readFileSync("src/certs/sae-1.crt"),
            key: fs.readFileSync("src/certs/sae-1.key"),
            ca: fs.readFileSync("src/certs/ca.crt"), // optional for dev
            rejectUnauthorized: false, // allow self-signed certs
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";

            res.on("data", (chunk) => {
                data += chunk;
            });

            res.on("end", () => {
                try {
                    const parsedData = JSON.parse(data);
                    // console.log("✅ Successfully fetched keys:", parsedData);
                    resolve(parsedData);
                } catch (error) {
                    console.error("❌ Failed to parse response:", error);
                    reject(new Error(`Failed to parse response: ${error}`));
                }
            });
        });

        req.on("error", (err) => {
            console.error("❌ Error fetching keys:", err);
            reject(err);
        });

        req.end();
    });
}

export function newKeys(number: number = 2, size: number = 1024) : Promise<any> {
    return new Promise((resolve,reject)=>{
        const options = {
            hostname: KME_ENC_HOST,
            port: 443,
            path: `/api/v1/keys/sae-2/enc_keys?number=${number}&size=${size}`,
            method: "GET",
            cert: certFile("sae-1.crt"),
            key: certFile("sae-1.key"),
            ca: certFile(CA_FILE),
            // rejectUnauthorized: false, // allow self-signed certs
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";
            res.on("data", (chunk) => data += chunk);
            res.on("end", () => {
              // Do not log the response: it contains raw key material.
              if (res.statusCode && res.statusCode >= 400) return reject(new Error(`KME returned HTTP ${res.statusCode}`));

              try {
                const parsed = JSON.parse(data);
                resolve(parsed);
              } catch (err) {
                reject(new Error("Invalid JSON response from KME"));
              }
            });
        });

        req.on("error", reject);
        req.end();
    });
}

export function newretrieveKeys(keyId:string) : Promise<any> {
    return new Promise((resolve,reject)=>{
        const options = {
            hostname: KME_DEC_HOST,
            port: 443,
            path: `/api/v1/keys/sae-1/dec_keys?key_ID=${encodeURIComponent(keyId)}`,
            method: "GET",
            cert: certFile("sae-2.crt"),
            key: certFile("sae-2.key"),
            ca: certFile(CA_FILE), // TLS to the KME is verified against its CA (was disabled)
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";

            res.on("data", (chunk) => data += chunk);
            res.on("end", () => {
                if (res.statusCode && res.statusCode >= 400) return reject(new Error(`KME returned HTTP ${res.statusCode}`));
                try { resolve(JSON.parse(data)); } catch { reject(new Error("Invalid JSON response from KME")); }
            });
        });

        req.on("error", reject);
        req.end();
    });
}