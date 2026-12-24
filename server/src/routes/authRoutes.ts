import { Router } from "express";
import { register, login } from "../controllers/authController";
import { protect, AuthRequest } from "../middleware/AuthRequest";
import { send } from "../controllers/emailController";
import { sendEncryptedEmail, decryptEmailController } from "../controllers/messageEncryption";
import { newKeys } from "../controllers/keyManger";
import { generateKey } from "../controllers/keyGenerationController";
const authRoute = Router();

authRoute.post('/register', register);
authRoute.post('/login', login);
authRoute.get('/test-session', protect, (req: AuthRequest, res) => {
    console.log('🎉 Protected route accessed by:', req.user?.email);
    res.json({
        message: 'Session verified',
        user: req.user
    });
});

// Debug route to check token availability
authRoute.get('/debug-session', protect, (req: AuthRequest, res) => {
    res.json({
        userObject: req.user,
        hasAccessToken: !!req.user?.accessToken,
        hasRefreshToken: !!req.user?.refreshToken,
        tokenLengths: {
            access: req.user?.accessToken?.length || 0,
            refresh: req.user?.refreshToken?.length || 0
        }
    });
});;

authRoute.post('/send-email', protect, send);
authRoute.post('/send-encrypted-email', protect, sendEncryptedEmail);
authRoute.post('/decrypt-email', protect, decryptEmailController);
authRoute.post('/generate', protect, generateKey);
export default authRoute;
