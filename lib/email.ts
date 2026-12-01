import "server-only";
import { Resend } from "resend";
import { absoluteInvoiceUrl } from "@/lib/invoice";

export async function sendOrderConfirmation(order: { order_number: string; email: string; total_inr: number; payment_method?: string; prepaid_inr?: number; cod_due_inr?: number }) {
  if (!process.env.RESEND_API_KEY || !process.env.ORDER_FROM_EMAIL) return { skipped: true };
  const resend = new Resend(process.env.RESEND_API_KEY);
  const invoiceUrl = absoluteInvoiceUrl(order.order_number, order.email);
  return resend.emails.send({
    from: process.env.ORDER_FROM_EMAIL,
    to: order.email,
    subject: `Your Carnival order ${order.order_number} is confirmed`,
    html: `<div style="font-family:Arial,sans-serif;color:#3a2926;max-width:560px;margin:auto"><h1 style="font-family:Georgia,serif;color:#7e3d38">Thank you for your order</h1><p>Your Carnival of Clothes edit is confirmed and being prepared with care.</p><p><strong>Order:</strong> ${order.order_number}<br/><strong>Total:</strong> ₹${Number(order.total_inr).toLocaleString("en-IN")}${order.payment_method === "cod_deposit" ? `<br/><strong>Paid online:</strong> ₹${Number(order.prepaid_inr || 0).toLocaleString("en-IN")}<br/><strong>Cash due at delivery:</strong> ₹${Number(order.cod_due_inr || 0).toLocaleString("en-IN")}` : ""}</p><p><a href="${invoiceUrl}" style="display:inline-block;border-radius:999px;background:#bb7068;color:white;padding:12px 20px;text-decoration:none">View your invoice</a></p><p>Use your order number and email on the Track Order page for delivery updates.</p></div>`,
  });
}
