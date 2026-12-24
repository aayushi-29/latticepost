import crypto from 'crypto';
import { AuthRequest } from "../middleware/AuthRequest";
import { Response, NextFunction } from "express";
import sendEmail from "../utils/emailServices";
import { fetchKeys,retrieveKeys,newKeys,newretrieveKeys } from './keyManger';
import {kyber} from 'kyber-crystals';
import { dilithium } from 'dilithium-crystals';
import { console } from 'inspector';


// interface EncryptionResult {
//     encryptedPayload: string;
//     metadata: string; // or more specific type
//     keyFingerprint: string;
// }

function base64url(buf: Buffer) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function oneTimePadEncrypt(message: string,key:Buffer) : Buffer {
    const messageBuffer = Buffer.from(message,'utf-8');
    const ciphertext = Buffer.alloc(messageBuffer.length);

    for(let i=0;i<messageBuffer.length;i++){
        ciphertext[i] = messageBuffer[i]^key[i];
    }

    return ciphertext;
}

function oneTimePadDecrypt(ciphertext: Buffer,key:Buffer) : string {
    const plaintext = Buffer.alloc(ciphertext.length);

    for(let i=0;i<ciphertext.length;i++){
        plaintext[i]=ciphertext[i]^key[i];
    }

    return plaintext.toString('utf-8');
}

async function pqcEncrypt(messaage:string,kyberPublicKey: Buffer,dilithiumPrivateKey:Buffer){

    const {secret,cyphertext:kyberCiphertext} = await kyber.encrypt(kyberPublicKey);

    const aesKey = Buffer.from(secret.slice(0,32));

    const {ciphertext,iv,tag} = aesGcmEncrypt(messaage,aesKey);

    const signature = await dilithium.sign(ciphertext,dilithiumPrivateKey);

    return {
        kyberCiphertext,ciphertext,iv,tag,signature
    };  
};

async function pqcDecrypt(kyberCiphertext:Buffer,ciphertext:Buffer,iv:Buffer,tag:Buffer,signature:Buffer,
    kyberPrivateKey:Buffer,dilithiumPublicKey:Buffer
) : Promise<string> {

    const isValid = await dilithium.verifyDetached(signature,ciphertext,dilithiumPublicKey);

    if(!isValid){
        throw new Error('Invalid Dilithium signature: message may be tampered');
    }

    const sharedSecret = await kyber.decrypt(kyberCiphertext,kyberPrivateKey);

    const aesKey = Buffer.from(sharedSecret.slice(0,32));

    const decrypted = aesGcmDecrypt(ciphertext,aesKey,iv,tag);

    return decrypted;
}

function generateUserSeed(email:string): Buffer {
    const salt = crypto.createHash('sha256').update(email).digest();
    return crypto.pbkdf2Sync(email,salt,100000, 32, 'sha256');
}

// AES-GCM encrypt (key: Buffer 32 bytes)
function aesGcmEncrypt(plaintext: string | Buffer, key: Buffer) {
    const iv = crypto.randomBytes(12); // 96-bit nonce
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(String(plaintext))), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { ciphertext, iv, tag };
}

// AES-GCM decrypt
function aesGcmDecrypt(ciphertext: Buffer, key: Buffer, iv: Buffer, tag: Buffer): string {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf-8');
}

// Generate encryption key from user emails (simple key derivation)
function generateSharedKey(senderEmail: string, recipientEmail: string): Buffer {
    const combined = [senderEmail, recipientEmail].sort().join(':');
    const salt = crypto.createHash('sha256').update(combined).digest();
    return crypto.pbkdf2Sync(combined, salt, 100000, 32, 'sha256');
}

// Build encrypted text message (as plain text email)
function buildEncryptedTextMessage(from: string, to: string, subject: string, metaJson: string, ciphertextB64: string) {
    // Ensure JSON is properly formatted and minified
    let cleanMetaJson;
    try {
        const parsed = JSON.parse(metaJson);
        cleanMetaJson = JSON.stringify(parsed); // Minify the JSON
    } catch (error) {
        console.error('Error parsing metadata JSON:', error);
        cleanMetaJson = metaJson;
    }

    const encryptedEmailBody = `--- ENCRYPTED METADATA ---
${cleanMetaJson}
--- ENCRYPTED PAYLOAD ---
${ciphertextB64}
--- END ENCRYPTED MESSAGE ---`;
    return encryptedEmailBody;
}

// Main encryption function
// export function encryptMessage(message: string, senderEmail: string, recipientEmail: string) {
//     console.log('🔐 Encrypting message...');
    
//     // Generate shared key based on sender/recipient emails
//     const key = generateSharedKey(senderEmail, recipientEmail);
    
//     // Encrypt the message
//     const { ciphertext, iv, tag } = aesGcmEncrypt(message, key);
    
//     // Combine ciphertext and authentication tag
//     const payload = Buffer.concat([ciphertext, tag]);
//     const payloadB64 = payload.toString('base64');
    
//     // Create metadata
//     const metadata = {
//         version: '1.0',
//         algorithm: 'AES-256-GCM',
//         iv: iv.toString('base64'),
//         tagLength: tag.length,
//         keyDerivation: 'email-based',
//         timestamp: new Date().toISOString(),
//         sender: senderEmail,
//         recipient: recipientEmail
//     };
    
//     console.log('✅ Message encrypted successfully');
    
//     return {
//         encryptedPayload: payloadB64,
//         metadata: JSON.stringify(metadata, null, 2),
//         keyFingerprint: crypto.createHash('sha256').update(key).digest('hex').substring(0, 16)
//     };
// }

// Decryption function for received messages
export const decryptMessage = async (encryptedPayload: string, metadata: any, senderEmail: string, recipientEmail: string) => {
    console.log('🔓 Decrypting message...');
    
    // Recreate the same key

    if(metadata.algorithm == 'OTP-QKD'){
        const response = await newretrieveKeys(metadata.keyId);
        const key = Buffer.from(response.keys[0].key,'base64');

        const ciphertext = Buffer.from(encryptedPayload,'base64');
        const decrypted = oneTimePadDecrypt(ciphertext,key);

        console.log('✅ OTP Message decrypted successfully');
        return decrypted;
    }

    if(metadata.algorithm == 'PQC'){

        const [dpkB64,kskB64] = metadata.kskdpk.split('.');
        const dilithiumPublicKey = Buffer.from(dpkB64,'base64');
        const kyberPrivateKey = Buffer.from(kskB64,'base64');

        const payload = Buffer.from(encryptedPayload,'base64');
        const [kyberCiphertextLength,ciphertextLength,tagLength,signatureLength] = 
        metadata.lengths.split(',').map(Number);

        let offset = 1;
        //const kyberCiphertext = payload.slice(offset,offset+kyberCiphertextLength);
        const kyberCiphertext = payload.subarray(offset,offset+kyberCiphertextLength);
        offset += kyberCiphertextLength;

        const ciphertext = payload.subarray(offset,offset+ciphertextLength);
        offset += ciphertextLength;

        const tag = payload.subarray(offset,offset+tagLength);
        offset += tagLength;

        const signature = payload.subarray(offset,offset+signatureLength);

        const iv = Buffer.from(metadata.iv,'base64');

        const decrypted = await pqcDecrypt(
            kyberCiphertext,
            ciphertext,
            iv,
            tag,
            signature,
            kyberPrivateKey,
            dilithiumPublicKey
        );

        console.log('✅ PQC message decrypted and verified successfully');
        return decrypted;
    }
    
    // Use recipient from metadata to ensure key derivation matches encryption
    const actualRecipient = metadata.recipient || recipientEmail;
    let key = generateSharedKey(senderEmail, actualRecipient);

    const keyID = metadata.keyId;
    if(keyID && keyID.length != 0) {
        const response = await newretrieveKeys(keyID);
        const rawKey = response.keys[0].key;
        key = Buffer.from(rawKey,'base64');
    }
    
    // Parse encrypted data
    const payload = Buffer.from(encryptedPayload, 'base64');
    const tagLength = metadata.tagLength || 16;
    const ciphertext = payload.slice(0, -tagLength);
    const tag = payload.slice(-tagLength);
    const iv = Buffer.from(metadata.iv, 'base64');
    
    // Decrypt
    const decrypted = aesGcmDecrypt(ciphertext, key, iv, tag);
    
    console.log('✅ Message decrypted successfully');
    console.log(decrypted);
    return decrypted;
}

// Controller function to send encrypted email
export const sendEncryptedEmail = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        console.log('📧 sendEncryptedEmail controller started');
        const { to, subject, message, body, type, size } = req.body;
        const messageText = message || body; // Accept both "message" and "body"
        const accessToken = req.user?.accessToken;
        const refreshToken = req.user?.refreshToken;
        const senderEmail = req.user?.email;

        console.log('🔍 Request data:', { to, subject, type, hasMessage: !!messageText });
        console.log('🔍 Auth data:', { senderEmail, hasAccessToken: !!accessToken, hasRefreshToken: !!refreshToken });

        if (!senderEmail || !accessToken || !refreshToken) {
            console.log('❌ Missing authentication');
            res.status(400).json({ error: 'Authentication required' });
            return;
        }

        if (!to || !messageText) {
            console.log('❌ Missing recipient or message');
            res.status(400).json({ error: 'Recipient and message are required' });
            return;
        }

        if(type=='None'){
            const sent = await sendEmail(accessToken,refreshToken,senderEmail,to,subject,messageText);
            if(sent){
                res.json({
                    success: true,
                    messageId: sent.messageId,
                    encrypted: false,
                    message: 'Encrypted email sent successfully'
                });
            };
            return;
        }

        console.log(`🔐 Preparing encrypted email from ${senderEmail} to ${to}`);

        // Encrypt the message
        console.log('🔒 Starting encryption...');
        const { encryptedPayload, metadata, keyFingerprint } = await encryptMessage(messageText, senderEmail, to, type);
        console.log('✅ Encryption complete');

        // Build encrypted text message
        console.log('📝 Building encrypted text content...');
        const encryptedTextContent = buildEncryptedTextMessage(
            senderEmail,
            to,
            subject || 'Secure Message',
            metadata,
            encryptedPayload
        );
        console.log('✅ Text content built');

        // Send using regular email service
        console.log('📤 Sending email via Gmail API...');
        const result = await sendEmail(
            accessToken,
            refreshToken,
            senderEmail,
            to,
            `${subject || 'Secure Message'} [Encrypted]`,
            encryptedTextContent
        );

        res.json({
            success: true,
            messageId: result.messageId,
            encrypted: true,
            keyFingerprint,
            metadata: JSON.parse(metadata),
            message: 'Encrypted email sent successfully'
        });

    } catch (err: any) {
        console.error("Encrypted Email Controller error:", err.message);
        res.status(500).json({ error: 'Failed to send encrypted email' });
    }
};

export const decryptEmailController = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        const { encryptedPayload, metadata, senderEmail } = req.body;
        const recipientEmail = req.user?.email;

        console.log('🔓 Simple decrypt request');
        console.log('📧 Recipient:', recipientEmail);
        console.log('📦 Has payload:', !!encryptedPayload);
        console.log('📋 Has metadata:', !!metadata);

        if (!recipientEmail) {
            return res.status(401).json({ error: 'User not authenticated' });
        }

        if (!encryptedPayload || !metadata) {
            return res.status(400).json({ error: 'Missing encryptedPayload or metadata' });
        }

        // Parse metadata if it's a string
        let metadataObj = metadata;
        if (typeof metadata === 'string') {
            metadataObj = JSON.parse(metadata);
        }

        console.log('📋 Metadata type:', typeof(metadataObj));
        console.log('📦 Payload type:', typeof(encryptedPayload));

        // The encryptedPayload should be a base64 string, not JSON
        let cleanPayload = encryptedPayload;
        if (typeof encryptedPayload === 'string') {
            // Remove any extra whitespace or newlines
            cleanPayload = encryptedPayload.trim().replace(/\r\n/g, '').replace(/\r/g, '').replace(/\n/g, '');
        }

        const actualSenderEmail = senderEmail || metadataObj.sender;

        // Decrypt the message
        const decryptedMessage = await decryptMessage(
            cleanPayload,
            metadataObj,
            actualSenderEmail,
            recipientEmail
        );

        res.json({
            success: true,
            message: decryptedMessage,
            sender: actualSenderEmail
        });

        console.log({
            success: true,
            message: decryptedMessage,
            sender: actualSenderEmail
        });

    } catch (err: any) {
        console.error("❌ Decrypt error:", err.message);
        res.status(500).json({ error: err.message });
    }
};


export const encryptMessage = async (message: string, senderEmail: string, recipientEmail: string, type: string) => {
    console.log('🔐 Encrypting message...');
    
    let key = generateSharedKey(senderEmail, recipientEmail);
    let keyId;
    if(type == 'QKD') {
        const response = await newKeys(1,256);
        const rawKey = response.keys[0].key;
        key = Buffer.from(rawKey,'base64');
        keyId = response.keys[0].key_ID;
    }
    if(type=='OTP'){
        const messageBytes = Buffer.from(message,'utf-8').length;
        const keyBits = messageBytes*8;
        const response = await newKeys(1,keyBits);
        const rawKey = response.keys[0].key;
        key = Buffer.from(rawKey,'base64');
        keyId = response.keys[0].key_ID;

        const ciphertext = oneTimePadEncrypt(message,key);
        const metadata = {
            algorithm: 'OTP-QKD',
            keyId: keyId,
            ciphertextLength: ciphertext.length,
            timestamp: new Date().toISOString(),
            sender: senderEmail ,
            recipient: recipientEmail
        };

        return {
            encryptedPayload: ciphertext.toString('base64'),
            metadata: JSON.stringify(metadata, null, 2),
            keyFingerprint: crypto.createHash('sha256').update(key).digest('hex').substring(0, 16)
        };
    }

    if(type=='PQC'){
        console.log('🔐 Starting PQC encryption...');

        const {publicKey:kyberPk, privateKey: kyberSk} = await kyber.keyPair();
        const {publicKey: dilithiumPk, privateKey:dilithiumSk} = await dilithium.keyPair();

        const pqcResult = await pqcEncrypt(message,Buffer.from(kyberPk),Buffer.from(dilithiumSk));

        const combinedPayload = Buffer.concat([
            Buffer.from([0]),
            pqcResult.kyberCiphertext,
            pqcResult.ciphertext,
            pqcResult.tag,
            pqcResult.signature
        ]);

        const metadata = {
            algorithm: 'PQC',
            iv: pqcResult.iv.toString('base64'),
            lengths: `${pqcResult.kyberCiphertext.length},${pqcResult.ciphertext.length},${pqcResult.tag.length},${pqcResult.signature.length}`,
            kskdpk: `${Buffer.from(dilithiumPk).toString('base64')}.${Buffer.from(kyberSk).toString('base64')}`,
            timestamp: new Date().toISOString(),
            sender: senderEmail,
            recipient: recipientEmail
        };

        console.log('✅ PQC encryption complete');

        return{
            encryptedPayload: combinedPayload.toString('base64'),
            metadata: JSON.stringify(metadata,null,2),
            keyFingerprint: crypto.createHash('sha256').update(kyberPk).digest('hex').substring(0,16)
        };
    }

    // Encrypt the message
    const { ciphertext, iv, tag } = aesGcmEncrypt(message, key);
    
    // Combine ciphertext and authentication tag
    const payload = Buffer.concat([ciphertext, tag]);
    const payloadB64 = payload.toString('base64');
    
    
    // Create metadata
    let metadata = {
        algorithm: 'AES-256-GCM',
        iv: iv.toString('base64'),
        tagLength: tag.length,
        keyId: '',
        keyDerivation: 'email-based',
        timestamp: new Date().toISOString(),
        sender: senderEmail ,
        recipient: recipientEmail
    };
    
    if(type == 'QKD'){
        metadata = {
            algorithm: 'QKD-AES',
            iv: iv.toString('base64'),
            tagLength: tag.length,
            keyId: keyId,
            keyDerivation: 'email-based',
            timestamp: new Date().toISOString(),
            sender: senderEmail,
            recipient: recipientEmail
        }
    }
    console.log('✅ Message encrypted successfully');
    
    return {
        encryptedPayload: payloadB64,
        metadata: JSON.stringify(metadata, null, 2),
        keyFingerprint: crypto.createHash('sha256').update(key).digest('hex').substring(0, 16)
    };
}
// export async function qkdencryptMessage(message: string, senderEmail: string, recipientEmail: string, type: string) : Promise<EncryptionResult> {
//     console.log('🔐 Encrypting message...');
    
//     try {
//         // Fetch QKD key
//         const response = await fetchKeys(1, 256);
//         const keyId = response.keys[0].key_ID;
//         const rawKey = response.keys[0].key;
        
//         // console.log('🔑 Raw key type:', typeof rawKey);
//         // console.log('🔑 Raw key length:', rawKey?.length);
//         // console.log('Raw Key :: ', rawKey);
//         // console.log("KEY ID :: ", keyId);
//         // console.log('🔑 Raw key (first 50 chars):', String(rawKey).substring(0, 50));

//         const key = Buffer.from(rawKey,'base64');
        
//         // console.log('✅ Final key length:', key.length);
//         // console.log("✅ Final key: ", key);
        
//         // Encrypt the message
//         const { ciphertext, iv, tag } = aesGcmEncrypt(message, key);
        
//         // Combine ciphertext and authentication tag
//         const payload = Buffer.concat([ciphertext, tag]);
//         const payloadB64 = payload.toString('base64');
        
//         // Create metadata
//         const metadata = {
//             version: '1.0',
//             algorithm: 'AES-256-GCM',
//             iv: iv.toString('base64'),
//             tagLength: tag.length,
//             keyId: keyId,
//             //ciphertext: ciphertext.toString('base64'),
//             timestamp: new Date().toISOString(),
//             sender: senderEmail,
//             recipient: recipientEmail
//         };
        
//         // console.log('✅ Message encrypted successfully');
//         // console.log('MetaData :: ', metadata);
        
//         return {
//             encryptedPayload: payloadB64,
//             metadata: JSON.stringify(metadata, null, 2),
//             keyFingerprint: crypto.createHash('sha256').update(key).digest('hex').substring(0, 16)
//         };
        
//     } catch (error: any) {
//         console.error('❌ QKD Encryption error:', error);
//         throw new Error(`QKD encryption failed: ${error.message}`);
//     }
// }

// export async function decryptMessageqkd(encryptedPayload: string, metadata: any, senderEmail: string, recipientEmail: string): Promise<String> {
//     console.log('🔓 Decrypting message...');
    
//     // Recreate the same key
//     // const key = generateSharedKey(senderEmail, recipientEmail);

//     const keyId=metadata.keyId
//     const response = await retrieveKeys(keyId);
//     const rawkey=response.keys[0].key;
    
//     const key=Buffer.from(rawkey,'base64');
//     // Parse encrypted data
//     const payload = Buffer.from(encryptedPayload, 'base64');
//     const tagLength = metadata.tagLength || 16;
//     const ciphertext = payload.slice(0, -tagLength);
//     const tag = payload.slice(-tagLength);
//     const iv = Buffer.from(metadata.iv, 'base64');
    
//     // Decrypt
//     const decrypted = aesGcmDecrypt(ciphertext, key, iv, tag);
    
//     console.log('✅ Message decrypted successfully');
//     return decrypted;
// }