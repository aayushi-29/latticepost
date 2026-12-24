import User from "../models/User";
import Jwt from "jsonwebtoken";
import { Request,Response,NextFunction } from "express";
import bcrypt from 'bcrypt';

const generateToken = (id:string) => {
    return Jwt.sign({id},process.env.JWT_SECRET as string,{
        expiresIn:'5h',
        algorithm:'HS256',
    })
};

export const register = async (req:Request,res:Response,next:NextFunction) =>{
    try{
        const {firstName,lastName,email,password} = req.body;

        if(!firstName || !lastName || !email || !password) {
            res.status(401).json({error:"Required all values"});
            return;
        }

        const userExist = await User.findOne({email:String(email).toLowerCase().trim()});
        if(userExist){
            res.status(409).json({error:"Already registered"});
            return;
        }
        const newPassword = await bcrypt.hash(password,10);
        const user = await User.create({firstName,lastName,email:String(email).toLowerCase().trim(),password:newPassword});
        res.status(201).json({message:"User Created"});
    }catch(err:any){
        console.log("Register Error :: ",err.message);
        res.status(400).json({message:"Registration failed"});
    }
};

export const login = async (req:Request,res:Response,next:NextFunction) => {
    const {email,password} = req.body;

        if(!email||!password) {
            res.status(401).json({message:"Required all values"});
            return;
        }
    try{
        const userExist = await User.findOne({email:String(email).toLowerCase().trim()});
        if(!userExist){
            res.status(401).json({message:"Invalid credentials"});
            return;
        }
        
        const checkpassword = await bcrypt.compare(password,userExist.password);
        if(!checkpassword){
            res.status(401).json({message:"Invalid credentials"});
            return;
        }
        const token=generateToken(userExist._id.toString());
        res.status(201).json({token:token});
    }catch(err:any){
        console.log("Login Error :: ",err.message);
        res.status(401).json({message:"Login Failed."});
    }
};
