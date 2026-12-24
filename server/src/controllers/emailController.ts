import { AuthRequest } from "../middleware/AuthRequest";
import { Response,NextFunction } from "express";
import sendEmail from "../utils/emailServices";

export const send = async(req:AuthRequest,res:Response,next:NextFunction) => {
    try{
        const {to,subject,body} = req.body;
        const accessToken = req.user?.accessToken || '';  
        const refreshToken = req.user?.refreshToken || '';
        const userEmail = req.user?.email || "null";

        const info = await sendEmail(accessToken,refreshToken,userEmail,to,subject,body);
        res.json(info);
    }catch(err:any){
        console.log("Email Controller error :: ",err.messaage);
        next(err);
    }
};