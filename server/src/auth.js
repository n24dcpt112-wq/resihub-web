import jwt from 'jsonwebtoken';
export function signToken(user){
 return jwt.sign({id:user.id,role:user.role,name:user.full_name,email:user.email},process.env.JWT_SECRET,{expiresIn:'12h'});
}
export function auth(req,res,next){
 const h=req.headers.authorization||'';
 if(!h.startsWith('Bearer ')) return res.status(401).json({message:'Vui lòng đăng nhập.'});
 try { req.user=jwt.verify(h.slice(7),process.env.JWT_SECRET); next(); }
 catch { return res.status(401).json({message:'Phiên đăng nhập hết hạn.'}); }
}
export const allow=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.status(403).json({message:'Bạn không có quyền thực hiện thao tác này.'});
