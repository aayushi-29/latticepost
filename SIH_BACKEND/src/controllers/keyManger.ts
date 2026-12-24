import https from 'https';
import fs from 'fs';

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
                    console.log("🔍 RAW RESPONSE:", data.slice(0, 500));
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
            hostname: "kme-1.acct-2983.etsi-qkd-api.qukaydee.com",
            port: 443,
            path: `/api/v1/keys/sae-2/enc_keys?number=${number}&size=${size}`,
            method: "GET",
            cert: fs.readFileSync("src/newCerts/sae-1.crt"),
            key: fs.readFileSync("src/newCerts/sae-1.key"),
            ca: fs.readFileSync("src/newCerts/account-2983-server-ca-qukaydee-com.crt"), // optional for dev
            // rejectUnauthorized: false, // allow self-signed certs
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";
            res.on("data", (chunk) => data += chunk);
            res.on("end", () => {
              console.log("STATUS:", res.statusCode);
              console.log("HEADERS:", res.headers);
              console.log("RAW RESPONSE:", data);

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
            hostname: "kme-2.acct-2983.etsi-qkd-api.qukaydee.com",
            port: 443,
            path: `/api/v1/keys/sae-1/dec_keys?key_ID=${keyId}`,
            method: "GET",
            cert: fs.readFileSync("src/newCerts/sae-2.crt"),
            key: fs.readFileSync("src/newCerts/sae-2.key"),
            ca: fs.readFileSync("src/newCerts/account-2983-server-ca-qukaydee-com.crt"), // optional for dev
            rejectUnauthorized: false, // allow self-signed certs
            headers: {
                "Accept": "application/json",
            },
        };

        const req = https.request(options, (res) => {
            let data = "";

            res.on("data", (chunk) => data += chunk);
            res.on("end", () => resolve(JSON.parse(data)));
        });

        req.on("error", reject);
        req.end();
    });
}