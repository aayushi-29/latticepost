import dotenv from 'dotenv';
dotenv.config();
import connectDB from './config/db';
import { createApp } from './app';
import { MongoKeyStore } from './keys/keyStore';

const app = createApp({ keyStore: new MongoKeyStore() });
connectDB();

const port = process.env.PORT || 8000;
app.listen(port, () => {
  console.log(`Server is listening at http://localhost:${port}`);
});
