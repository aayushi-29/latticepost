import { fetchKeys,retrieveKeys } from "./keyManger";
import { newKeys,newretrieveKeys } from "./keyManger";

// async function main() {
//     try {
//         const keys = await fetchKeys(1, 512);
//         console.log("🔑 fetched keys:", keys);
//         return keys;
//     } catch (error) {
//         console.error("🚫 Failed to fetch keys:", error);
//         process.exit(1);
//     }
// }

async function main() {
    try {
        const keys = await newKeys(10,10000);
        console.log("🔑 fetched keys:", keys);
        return keys;
    } catch (error) {
        console.error("🚫 Failed to fetch keys:", error);
        process.exit(1);
    }
}

// async function main() {
//     try {
//         const keys = await newretrieveKeys('9b042a20-ddcf-416e-9c60-b566c0e64564');
//         console.log("🔑 Retrieved keys:", keys);
//         return keys;
//     } catch (error) {
//         console.error("🚫 Failed to fetch keys:", error);
//         process.exit(1);
//     }
// }

// Run if this file is executed directly
if (require.main === module) {
    main();
}