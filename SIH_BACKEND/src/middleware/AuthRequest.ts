import jwt, { JwtPayload } from 'jsonwebtoken';
import { Request,Response,NextFunction } from 'express';
import { decodeNextAuthToken } from './nextAuthJwt';

interface NextAuthJwtPayload extends JwtPayload {
    email?: string;
    name?: string;
    picture?: string;
    sub?: string;
    jti?: string;
    accessToken?: string;    
    refreshToken?: string;  
}

export interface AuthRequest extends Request{
    user?: NextAuthJwtPayload;
}

export const protect = async(req:AuthRequest,res:Response,next:NextFunction) => {
    console.log('🛡️ Protect middleware called for:', req.method, req.url);
    
    try{
        // Check Authorization header first (for production cross-origin)
        const authHeader = req.headers.authorization;
        let sessionToken = authHeader?.split(' ')[1];
        
        // Fallback to cookies (for local development same-origin)
        if (!sessionToken) {
            sessionToken = req.cookies?.['__Secure-next-auth.session-token'] ||
                          req.cookies?.['next-auth.session-token'] || 
                          req.cookies?.['__Host-next-auth.session-token'];
        }
        
        console.log('🎫 Session token found:', !!sessionToken);
        console.log('🔍 Token source:', authHeader ? 'Authorization header' : 'Cookies');
        console.log('🔍 Checking cookies:', {
            secure: !!req.cookies?.['__Secure-next-auth.session-token'],
            regular: !!req.cookies?.['next-auth.session-token'],
            host: !!req.cookies?.['__Host-next-auth.session-token']
        });
        
        if(!sessionToken){
            console.log('❌ No session token found');
            res.status(401).json({ error: 'No session token found' });
            return;
        }

        // Preferred: decrypt the NextAuth session token locally with the shared secret.
        const decoded = await decodeNextAuthToken(sessionToken);
        if (decoded?.email) {
            if (decoded.exp && decoded.exp * 1000 < Date.now()) {
                res.status(401).json({ error: 'Session expired' });
                return;
            }
            req.user = {
                email: decoded.email, name: decoded.name, picture: decoded.picture, sub: decoded.sub,
                accessToken: decoded.accessToken, refreshToken: decoded.refreshToken,
            };
            next();
            return;
        }

        // If token came from Authorization header, it's the full session token - decode it
        if (authHeader) {
            console.log('🔓 Decoding session token from Authorization header...');
            // For now, make a request to NextAuth with the token as a cookie
            const nextAuthUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
            
            const sessionResponse = await fetch(`${nextAuthUrl}/api/auth/session`, {
                headers: {
                    'Cookie': `__Secure-next-auth.session-token=${sessionToken}; next-auth.session-token=${sessionToken}`
                }
            });
            
            if (sessionResponse.ok) {
                const sessionData = await sessionResponse.json();
                if (sessionData?.user) {
                    req.user = {
                        email: sessionData.user.email,
                        name: sessionData.user.name,
                        picture: sessionData.user.image,
                        sub: sessionData.user.id,
                        accessToken: sessionData.accessToken,
                        refreshToken: sessionData.refreshToken
                    };
                    console.log('✅ User authenticated from header:', req.user.email);
                    next();
                    return;
                }
            }
        }

        // Cookie-based authentication
        console.log('🍪 Processing cookie-based authentication...');

        // Check if it's a JWT format (3 parts separated by dots)
        const tokenParts = sessionToken.split('.');
        console.log('🔍 Token parts:', tokenParts.length);
        
        if (tokenParts.length === 3) {
            // JWT token - verify directly
            console.log('📝 Attempting JWT verification...');
            try {
                const verified = jwt.verify(sessionToken, process.env.NEXTAUTH_SECRET as string) as NextAuthJwtPayload;
                req.user = verified;
                console.log('✅ JWT verification successful');
                next();
                return;
            } catch (jwtError: any) {
                console.error('❌ JWT verification failed:', jwtError.message);
                // Fall through to database session lookup
            }
        }

        // Database session - validate with NextAuth API
        const nextAuthUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
        console.log('🌐 Validating with NextAuth API:', nextAuthUrl);
        
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout
        
        // For Authorization header tokens, pass the token in the Authorization header to NextAuth
        const headers: any = {};
        if (req.headers.authorization) {
            headers['Authorization'] = req.headers.authorization;
        } else {
            headers['Cookie'] = `next-auth.session-token=${sessionToken}`;
        }
        
        const sessionResponse = await fetch(`${nextAuthUrl}/api/auth/session`, {
            headers,
            signal: controller.signal
        });
        
        clearTimeout(timeoutId);
        console.log('📡 NextAuth API response status:', sessionResponse.status);

        if (!sessionResponse.ok) {
            console.log('❌ Session response not OK');
            res.status(401).json({ error: 'Invalid session' });
            return;
        }

        console.log('📥 Parsing session data...');
        const sessionData = await sessionResponse.json();
        console.log('📋 Session data received:', { 
            hasUser: !!sessionData?.user, 
            hasAccessToken: !!sessionData?.accessToken,
            userEmail: sessionData?.user?.email 
        });
        
        if (!sessionData || !sessionData.user) {
            console.log('❌ Invalid session data');
            res.status(401).json({ error: 'Invalid session' });
            return;
        }

        // Map NextAuth session to our format
        console.log('🗺️ Mapping session to user object...');
        req.user = {
            email: sessionData.user.email,
            name: sessionData.user.name,
            picture: sessionData.user.image,
            sub: sessionData.user.id || sessionData.sub,
            accessToken: sessionData.accessToken || sessionData.token?.accessToken,
            refreshToken: sessionData.refreshToken || sessionData.token?.refreshToken
        };

        console.log('✅ User authenticated:', req.user.email);
        console.log('🔑 Has access token:', !!req.user.accessToken);
        console.log('🚀 Calling next()...');
        next();

    } catch (error: any) {
        console.error('Token verification error:', error.message);
        res.status(401).json({ error: 'Token verification failed' });
    }
}