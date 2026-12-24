import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import compression from 'compression';
import zlib from 'zlib';
import connectDB from './config/db';
import dotenv from 'dotenv';
import authRoute from './routes/authRoutes';
import cookieParser = require('cookie-parser');

dotenv.config();
const app = express();
app.use(cors({
    origin: ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5173', 'http://localhost:4173', 'https://qumail-xi.vercel.app'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie']
}));
app.use(cookieParser()); 

// Add compression middleware to gzip all responses
// app.use(compression());

// // Gzip decompression middleware for gzipped requests
// app.use((req: Request, res: Response, next: NextFunction) => {
//     if (req.headers['content-encoding'] === 'gzip') {
//         const data: Buffer[] = [];
//         req.on('data', (chunk: Buffer) => data.push(chunk));
//         req.on('end', () => {
//             const buffer = Buffer.concat(data);
//             zlib.gunzip(buffer, (err, result) => {
//                 if (err) {
//                     console.error('Gzip decompression error:', err);
//                     return next(err);
//                 }
//                 // Parse the decompressed JSON and set it as request body
//                 try {
//                     req.body = JSON.parse(result.toString());
//                     next();
//                 } catch (parseError) {
//                     console.error('JSON parse error after decompression:', parseError);
//                     next(parseError);
//                 }
//             });
//         });
//     } else {
//         next();
//     }
// });

// Increase body parser limits for large payloads
app.use(express.json({ 
    limit: '50mb'
}));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

app.use((req, res, next) => {
  console.log("🌍 Incoming request:", req.method, req.url);
  next();
});

app.use('/api/auth',authRoute);

connectDB();

const port = process.env.PORT || 8000;
app.listen(port,()=>{
    console.log(`Server is listening at http://localhost:${port}`);
});