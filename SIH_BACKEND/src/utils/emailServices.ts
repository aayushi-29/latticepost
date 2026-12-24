import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';

const sendEmail = async(accessToken:string, refreshToken:string, from:string,
    to:string, subject:string, text:string) => {
        try{
            console.log('📧 Gmail API - Sending email...');
            console.log('From:', from, 'To:', to, 'Subject:', subject);

            // Create OAuth2 client
            const oauth2Client = new OAuth2Client(
                process.env.GOOGLE_CLIENT_ID,
                process.env.GOOGLE_CLIENT_SECRET,
                'http://localhost:3000/api/auth/callback/google'
            );

            // Set credentials
            oauth2Client.setCredentials({
                access_token: accessToken,
                refresh_token: refreshToken
            });

            // Create Gmail API instance
            const gmail = google.gmail({ 
                version: 'v1', 
                auth: oauth2Client 
            });

            // Create email content
            const emailContent = createEmailContent(from, to, subject, text);
            
            // Convert to base64url format
            const base64Email = Buffer.from(emailContent)
                .toString('base64')
                .replace(/\+/g, '-')
                .replace(/\//g, '_')
                .replace(/=+$/, '');

            // Send email via Gmail API
            const response = await gmail.users.messages.send({
                userId: 'me',
                requestBody: {
                    raw: base64Email
                }
            });

            console.log('✅ Gmail API - Email sent successfully!');
            console.log('Message ID:', response.data.id);
            
            return {
                success: true,
                messageId: response.data.id,
                threadId: response.data.threadId,
                labelIds: response.data.labelIds
            };

        } catch(err:any) {
            console.log("Gmail API ERROR ::", err.message);
            console.log("Full error details:", err);
            console.log("Error response:", err.response?.data);
            console.log("Error status:", err.response?.status);
            console.log("Request details:", {
                from, to, subject,
                textLength: text?.length,
                isEncrypted: text.includes('--- ENCRYPTED METADATA ---')
            });
            throw err;
        }
}

// Helper function to create proper email format
// Strip CR/LF so a crafted subject or address cannot inject extra MIME headers (e.g. Bcc:).
const headerSafe = (v: unknown) => String(Array.isArray(v) ? v.join(', ') : v ?? '').replace(/[\r\n]+/g, ' ');

export function createEmailContent(from:string, to:string, subject:string, text:string): string {
    from = headerSafe(from); to = headerSafe(to); subject = headerSafe(subject);
    // Check if this is encrypted content (contains our markers)
    const isPqArmor = text.includes('-----BEGIN QUMAIL PQ MESSAGE-----');
    const isEncryptedContent = isPqArmor || (text.includes('--- ENCRYPTED METADATA ---') && text.includes('--- ENCRYPTED PAYLOAD ---'));
    
    // Limit text size to prevent issues. Ciphertext must never be truncated (it would be unreadable).
    const maxTextLength = isPqArmor ? 30_000_000 : 1000000;
    if (isPqArmor && text.length > maxTextLength) throw new Error('Encrypted message is too large to send');
    const safeText = text.length > maxTextLength ? text.substring(0, maxTextLength) + '...[TRUNCATED]' : text;
    
    if (isEncryptedContent) {
        // For encrypted content, send as plain text without any HTML formatting
        const messageParts = [
            `From: ${from}`,
            `To: ${to}`, 
            `Subject: ${subject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=UTF-8',
            '',
            safeText  // Send the encrypted content as-is
        ];
        
        return messageParts.join('\r\n');
    } else {
        // For regular emails, use HTML formatting
        const messageParts = [
            `From: ${from}`,
            `To: ${to}`, 
            `Subject: ${subject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/html; charset=UTF-8',
            '',
            `<html>
                <body>
                    <div style="font-family: Arial, sans-serif; line-height: 1.6;">
                        ${safeText.replace(/\n/g, '<br>').replace(/\r/g, '')}
                    </div>
                    <hr style="margin: 20px 0; border: 1px solid #eee;">
                    <p style="font-size: 12px; color: #666;">
                        This email was sent via Gmail API through your authenticated account.
                    </p>
                </body>
            </html>`
        ];
        
        return messageParts.join('\r\n');
    }
}

export default sendEmail;