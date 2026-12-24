import { Response } from 'express';
import { AuthRequest } from '../middleware/AuthRequest';
import { newKeys } from './keyManger';

export const generateKey = async (req: AuthRequest, res: Response) => {
    try {
        const { keySize } = req.body;

        // Validate keySize parameter
        if (!keySize || typeof keySize !== 'number' || keySize <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid key size. Please provide a positive number in bytes.'
            });
        }

        console.log(`🔑 Generating quantum key with size: ${keySize} bytes (${keySize / 1024} KB)`);

        // Calculate number of keys and size per key
        // The newKeys function expects (number, size) where size is in bytes
        const numberOfKeys = 1;
        const sizePerKey = keySize;

        // Call the newKeys function from keyManger
        const result = await newKeys(numberOfKeys, sizePerKey);

        console.log('✅ Key generation successful:', result);

        // Return the generated key data
        return res.status(200).json({
            success: true,
            message: 'Key generated successfully',
            key: result.keys?.[0]?.key || result,
            keyId: result.keys?.[0]?.key_ID || null,
            data: result
        });

    } catch (error) {
        console.error('❌ Error generating key:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to generate key',
            error: error instanceof Error ? error.message : 'Unknown error occurred'
        });
    }
};
