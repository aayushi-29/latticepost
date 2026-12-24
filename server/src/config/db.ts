import dbname from "../utils/dbname";
import mongoose from "mongoose";

const connectDB = async () => {
    const url = `${process.env.MONGO_URL as string}/${dbname as string}`;
    try{
        const conn  = await mongoose.connect(`${url}`);
        console.log(`MongoDB Connected ${conn.connection.host}`);
    }catch(err:any){
        console.log("MongoDB Connection Error :: ", err.message);
        process.exit(1);
    }
};

export default connectDB;
