import dotenv from 'dotenv';dotenv.config();
import bcrypt from 'bcryptjs';
import {query,pool} from './db.js';
const addUser=async(full_name,email,password,role,apartment_id=null,specialty=null)=>{
 const exists=await query('SELECT id FROM users WHERE email=?',[email]);if(exists.length)return exists[0].id;
 const r=await query("INSERT INTO users(full_name,email,password_hash,role,status,apartment_id) VALUES(?,?,?,?, 'active',?)",[full_name,email,await bcrypt.hash(password,12),role,apartment_id]);
 if(role==='technician')await query('INSERT INTO staff_profiles(user_id,specialty,qualification) VALUES(?,?,?)',[r.insertId,specialty||'Điện nước','Trung cấp']);
 return r.insertId;
};
try{
 let a=await query('SELECT id FROM apartments WHERE code=?',['A-1205']);
 let apt=a[0]?.id;if(!apt){const r=await query("INSERT INTO apartments(code,building,floor_no,area,status) VALUES('A-1205','Tòa A',12,85,'occupied')");apt=r.insertId;}
 await addUser('Trần Văn B','admin@resihub.vn','Admin@123','manager');
 await addUser('Nguyễn Văn K','kythuat@resihub.vn','Tech@123','technician',null,'Điện nước');
 await addUser('Lê Thị C','cudan@resihub.vn','Resident@123','resident',apt);
 const demoFees=[['Phí quản lý',8000,'m²'],['Phí gửi xe',100000,'tháng'],['Tiền nước',15000,'m³'],['Tiền điện',3500,'kWh']];
 for(const f of demoFees){const old=await query('SELECT id FROM fees WHERE name=? LIMIT 1',[f[0]]);if(old.length)await query('UPDATE fees SET unit_price=?,unit=?,active=1 WHERE id=?',[f[1],f[2],old[0].id]);else await query('INSERT INTO fees(name,unit_price,unit) VALUES(?,?,?)',[f[0],f[1],f[2]]);}
 const inv=await query('SELECT id FROM invoices LIMIT 1');
 if(!inv.length)await query("INSERT INTO invoices(invoice_code,apartment_id,period,amount,due_date,status,details) VALUES('INV-2026-0001',?,'12/2026',1000000,'2026-12-25','unpaid',?)",[apt,JSON.stringify([{name:'Phí quản lý',amount:500000},{name:'Phí gửi xe',amount:100000},{name:'Điện & nước',amount:400000}])]);
 const am=await query('SELECT id FROM amenities LIMIT 1');
 if(!am.length)for(const x of [['Hồ bơi','Thể thao','Hồ bơi cư dân','Tầng 3'],['Phòng gym','Thể thao','Phòng tập thể thao','Tầng 2'],['Bãi đỗ xe','Gửi xe','Khu vực gửi xe','Tầng hầm'],['Phòng sinh hoạt cộng đồng','Cộng đồng','Không gian sinh hoạt','Tòa A']])await query('INSERT INTO amenities(name,category,description,location) VALUES(?,?,?,?)',x);
 const an=await query('SELECT id FROM announcements LIMIT 1');
 if(!an.length){const m=(await query("SELECT id FROM users WHERE role='manager' LIMIT 1"))[0];await query('INSERT INTO announcements(title,content,audience,created_by) VALUES(?,?,?,?)',['Thông báo phí dịch vụ tháng 12','Kính mời cư dân kiểm tra hóa đơn phí dịch vụ tháng 12/2026.','all',m.id]);}
 console.log('Seed completed.');
}catch(e){console.error(e);}finally{await pool.end();}
