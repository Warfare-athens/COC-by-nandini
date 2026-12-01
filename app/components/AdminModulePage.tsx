import { AdminCreateForm, AdminRecordAction } from "@/app/components/AdminModuleActions";
import { AdminEmptyState, AdminPageHeader, AdminPanel, AdminStatCard } from "@/app/components/AdminUI";
import AdminReviewsManager from "@/app/components/AdminReviewsManager";
import { commerceConfigured, getSupabaseAdmin } from "@/db";
import { BLOG_POSTS } from "@/lib/blogs";

export type AdminModule = "content" | "images" | "reviews" | "templates" | "partnerships" | "invoices" | "tracking" | "stock-requests" | "coupon-leads" | "feedback" | "customers" | "login-activity" | "data-export";
type Row = Record<string, unknown>;
const text = (value: unknown) => String(value ?? "—");
const date = (value: unknown) => value ? new Date(String(value)).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const money = (value: unknown) => `₹${Number(value || 0).toLocaleString("en-IN")}`;
const statusClass = (value: unknown) => ["active", "approved", "published", "paid", "delivered", "resolved", "notified", "recovered", "converted"].includes(String(value)) ? "good" : ["rejected", "failed", "cancelled", "archived", "closed"].includes(String(value)) ? "bad" : "warn";

function Head({ title, action }: { title: string; action?: React.ReactNode }) { return <AdminPageHeader title={title} actions={action} />; }
function Kpis({ items }: { items: [string, React.ReactNode][] }) { return <div className="admin-kpis">{items.map(([label, value]) => <AdminStatCard label={label} value={value} key={label} />)}</div>; }
function Empty({ label = "No records yet." }: { label?: string }) { return <AdminEmptyState title={label} />; }
function Panel({ title, children }: { title: string; children: React.ReactNode }) { return <AdminPanel title={title}>{children}</AdminPanel>; }

async function rows(table: string, select = "*", order = "created_at", limit = 200): Promise<Row[]> {
  if (!commerceConfigured()) return [];
  const { data, error } = await getSupabaseAdmin().from(table).select(select).order(order, { ascending: false }).limit(limit);
  if (error) throw new Error(`Unable to load ${table}: ${error.message}`);
  return (data || []) as unknown as Row[];
}

export default async function AdminModulePage({ module }: { module: AdminModule }) {

  if (module === "content") {
    const [entries, subscribers] = await Promise.all([
      rows("content_entries"),
      rows("newsletter_subscribers", "id,email,status,source,subscribed_at", "subscribed_at", 500),
    ]);
    return <><Head title="Content"/><Kpis items={[["Managed content", entries.length], ["Published", entries.filter(r=>r.status==="published").length], ["Built-in guides", BLOG_POSTS.length], ["Subscribers", subscribers.filter(r=>r.status==="subscribed").length]]}/><Panel title="Add content"><AdminCreateForm module="content"/></Panel><Panel title="Content library">{entries.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Title</th><th>Type</th><th>Status</th><th>Updated</th><th>Action</th></tr></thead><tbody>{entries.map(row=><tr key={text(row.id)}><td><b>{text(row.title)}</b><small className="admin-row-sub">/{text(row.slug)}</small></td><td>{text(row.type)}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td>{date(row.updated_at)}</td><td><AdminRecordAction module="content" id={text(row.id)} current={text(row.status)} options={["draft","published","archived"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel><Panel title="Newsletter subscribers">{subscribers.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Email</th><th>Source</th><th>Status</th><th>Subscribed</th></tr></thead><tbody>{subscribers.map(row=><tr key={text(row.id)}><td><b>{text(row.email)}</b></td><td>{text(row.source)}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td>{date(row.subscribed_at)}</td></tr>)}</tbody></table></div>:<Empty label="No newsletter subscribers yet."/>}</Panel></>;
  }

  if (module === "images") {
    const [assets, productImages] = await Promise.all([rows("media_assets"), rows("product_images", "id,url,alt_text,is_hero,created_at,products(name)")]);
    const all: Row[] = [...assets.map(item=>({...item,source:"Library"})), ...productImages.map(item=>({...item,source:"Product"}))];
    return <><Head title="Images"/><Kpis items={[["Library", assets.length], ["Product images", productImages.length], ["Total assets", all.length], ["Missing alt text", all.filter(r=>!r.alt_text).length]]}/><Panel title="Upload"><AdminCreateForm module="media"/></Panel><Panel title="Image library">{all.length?<div className="admin-media-grid">{all.map((row,index)=><article className="admin-media-tile" key={`${text(row.id)}-${index}`}><img src={text(row.url)} alt={text(row.alt_text || "Carnival of Clothes image")}/><div><small>{text(row.alt_text || row.filename || "No alt text")}</small><small>{text(row.source)} · {text(row.folder || "products")}</small></div></article>)}</div>:<Empty/>}</Panel></>;
  }

  if (module === "reviews") {
    const reviews = await rows("product_reviews", "id,product_id,customer_name,email,rating,title,body,image_url,status,is_verified,created_at,products(name)");
    const products = await rows("products", "id,name", "name", 500);
    return <><Head title="Reviews"/><Kpis items={[["All reviews",reviews.length],["Pending",reviews.filter(r=>r.status==="pending").length],["Approved",reviews.filter(r=>r.status==="approved").length],["Average rating",reviews.length?(reviews.reduce((sum,r)=>sum+Number(r.rating||0),0)/reviews.length).toFixed(1):"—"]]}/><Panel title="Review management"><AdminReviewsManager initialReviews={reviews as never} products={products as never}/></Panel></>;
  }

  if (module === "templates") {
    const templates = await rows("admin_templates");
    return <><Head title="Templates"/><Kpis items={[["Templates",templates.length],["Active",templates.filter(r=>r.is_active).length],["Email",templates.filter(r=>r.type==="email").length],["Content",templates.filter(r=>r.type==="content").length]]}/><Panel title="New template"><AdminCreateForm module="templates"/></Panel><Panel title="Saved templates">{templates.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Type</th><th>Subject</th><th>Status</th><th>Action</th></tr></thead><tbody>{templates.map(row=><tr key={text(row.id)}><td><b>{text(row.name)}</b></td><td>{text(row.type)}</td><td>{text(row.subject)}</td><td><span className={`admin-status ${row.is_active?"good":"bad"}`}>{row.is_active?"active":"inactive"}</span></td><td><AdminRecordAction module="templates" id={text(row.id)} current={row.is_active?"active":"inactive"} options={["active","inactive"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "partnerships") {
    const partnerships = await rows("partnerships");
    return <><Head title="Partnerships"/><Kpis items={[["Contacts",partnerships.length],["Leads",partnerships.filter(r=>r.status==="lead").length],["Active",partnerships.filter(r=>r.status==="active").length],["Pipeline",money(partnerships.reduce((sum,r)=>sum+Number(r.value_inr||0),0))]]}/><Panel title="Add partnership"><AdminCreateForm module="partnerships"/></Panel><Panel title="Pipeline">{partnerships.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Contact</th><th>Type</th><th>Value</th><th>Status</th><th>Update</th></tr></thead><tbody>{partnerships.map(row=><tr key={text(row.id)}><td><b>{text(row.name)}</b><small className="admin-row-sub">{text(row.company)} · {text(row.email)}</small></td><td>{text(row.type)}</td><td>{money(row.value_inr)}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td><AdminRecordAction module="partnerships" id={text(row.id)} current={text(row.status)} options={["lead","contacted","negotiating","active","closed"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "invoices") {
    const invoices = await rows("orders", "id,order_number,email,phone,status,total_inr,prepaid_inr,cod_due_inr,payment_status,payment_method,fulfillment_status,placed_at,addresses:shipping_address_id(full_name,city,state)", "placed_at");
    const paidInvoices = invoices.filter((r) => ["paid", "partially_paid"].includes(String(r.payment_status)));
    const pendingInvoices = invoices.filter((r) => !["paid", "partially_paid"].includes(String(r.payment_status)));
    const totalPaidBilled = paidInvoices.reduce((sum, r) => sum + Number(r.payment_status === "partially_paid" ? r.prepaid_inr || 0 : r.total_inr || 0), 0);
    return (
      <>
        <Head title="Invoices" />
        <Kpis
          items={[
            ["Total Invoices", invoices.length],
            ["Paid Invoices", paidInvoices.length],
            ["Awaiting Payment", pendingInvoices.length],
            ["Total Billed", money(totalPaidBilled)],
          ]}
        />
        <Panel title="Order Invoices">
          {invoices.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th>Document</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((row) => {
                    const addr = (row.addresses || {}) as Row;
                    const customerName = text(addr.full_name || row.email);
                    const isPaid = ["paid", "partially_paid"].includes(String(row.payment_status));
                    return (
                      <tr key={text(row.id)}>
                        <td>
                          <b>INV-{text(row.order_number)}</b>
                          <small className="admin-row-sub">{date(row.placed_at)}</small>
                        </td>
                        <td>
                          <b>{customerName}</b>
                          <small className="admin-row-sub">
                            {text(row.email)} {row.phone ? `· ${text(row.phone)}` : ""}
                          </small>
                        </td>
                        <td>
                          <b>{money(row.total_inr)}</b>
                        </td>
                        <td>
                          <span className={`admin-status ${isPaid ? "good" : "warn"}`}>
                            {row.payment_status === "partially_paid" ? `Deposit paid · ₹${Number(row.cod_due_inr || 0).toLocaleString("en-IN")} COD due` : isPaid ? "Paid" : "Awaiting Payment"}
                          </span>
                        </td>
                        <td>
                          <a
                            className="admin-small-button"
                            href={`/admin/invoices/${text(row.id)}`}
                            target="_blank"
                            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                          >
                            <span>View / Print PDF ↗</span>
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty label="No invoices yet. Invoices are automatically generated when orders are placed." />
          )}
        </Panel>
      </>
    );
  }

  if (module === "tracking") {
    const tracking = await rows("fulfillments", "id,order_id,status,carrier,tracking_number,tracking_url,estimated_delivery_at,updated_at,orders(order_number,email)", "updated_at");
    return <><Head title="Tracking"/><Kpis items={[["Shipments",tracking.length],["Processing",tracking.filter(r=>r.status==="processing").length],["In transit",tracking.filter(r=>["shipped","out_for_delivery"].includes(text(r.status))).length],["Delivered",tracking.filter(r=>r.status==="delivered").length]]}/><Panel title="Shipment tracking">{tracking.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Order</th><th>Updated</th><th>Carrier</th><th>Tracking</th><th>Status</th><th>Open</th></tr></thead><tbody>{tracking.map(row=>{const order=(row.orders||{}) as Row;return <tr key={text(row.id)}><td><b>{text(order.order_number)}</b><small className="admin-row-sub">{text(order.email)}</small></td><td data-date={text(row.updated_at)}>{date(row.updated_at)}</td><td>{text(row.carrier)}</td><td>{text(row.tracking_number)}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td><a className="admin-small-button" href={`/admin/orders/${text(row.order_id)}`}>Manage</a></td></tr>})}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "stock-requests") {
    const requests = await rows("stock_requests", "id,customer_name,email,phone,requested_size,status,created_at,products(name)");
    return <><Head title="Stock Requests"/><Kpis items={[["Requests",requests.length],["Waiting",requests.filter(r=>r.status==="requested").length],["Notified",requests.filter(r=>r.status==="notified").length],["Converted",requests.filter(r=>r.status==="converted").length]]}/><Panel title="Add request"><AdminCreateForm module="stock-requests"/></Panel><Panel title="Requests">{requests.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Customer</th><th>Product / size</th><th>Date</th><th>Status</th><th>Update</th></tr></thead><tbody>{requests.map(row=><tr key={text(row.id)}><td><b>{text(row.customer_name)}</b><small className="admin-row-sub">{text(row.email)} · {text(row.phone)}</small></td><td>{text(row.requested_size)}</td><td>{date(row.created_at)}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td><AdminRecordAction module="stock-requests" id={text(row.id)} current={text(row.status)} options={["requested","contacted","notified","converted","closed"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "coupon-leads") {
    const [promotions,uses] = await Promise.all([rows("promotions"),rows("orders", "id,coupon_code,total_inr,email,placed_at", "placed_at")]); const couponUses=uses.filter(r=>r.coupon_code);
    return <><Head title="Coupons"/><Kpis items={[["Coupons",promotions.length],["Active",promotions.filter(r=>r.is_active).length],["Redemptions",couponUses.length],["Coupon revenue",money(couponUses.reduce((sum,r)=>sum+Number(r.total_inr||0),0))]]}/><Panel title="Create coupon"><AdminCreateForm module="coupons"/></Panel><Panel title="Coupons">{promotions.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Coupon</th><th>Offer</th><th>Usage</th><th>Status</th><th>Action</th></tr></thead><tbody>{promotions.map(row=><tr key={text(row.id)}><td><b>{text(row.code)}</b><small className="admin-row-sub">{text(row.name)}</small></td><td>{text(row.type)} · {text(row.value)}</td><td>{text(row.usage_count)} / {text(row.usage_limit)}</td><td><span className={`admin-status ${row.is_active?"good":"bad"}`}>{row.is_active?"active":"inactive"}</span></td><td><AdminRecordAction module="coupons" id={text(row.id)} current={row.is_active?"active":"inactive"} options={["active","inactive"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "feedback") {
    const feedback = await rows("customer_feedback");
    return <><Head title="Feedback"/><Kpis items={[["All feedback",feedback.length],["New",feedback.filter(r=>r.status==="new").length],["Resolved",feedback.filter(r=>r.status==="resolved").length],["Average rating",feedback.filter(r=>r.rating).length?(feedback.reduce((s,r)=>s+Number(r.rating||0),0)/feedback.filter(r=>r.rating).length).toFixed(1):"—"]]}/><Panel title="Customer feedback">{feedback.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Customer</th><th>Message</th><th>Rating</th><th>Status</th><th>Update</th></tr></thead><tbody>{feedback.map(row=><tr key={text(row.id)}><td><b>{text(row.name)}</b><small className="admin-row-sub">{text(row.email)}</small></td><td>{text(row.message)}</td><td>{row.rating?`${text(row.rating)}/5`:"—"}</td><td><span className={`admin-status ${statusClass(row.status)}`}>{text(row.status)}</span></td><td><AdminRecordAction module="feedback" id={text(row.id)} current={text(row.status)} options={["new","in_progress","resolved","archived"]}/></td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "customers") {
    const orders = await rows("orders", "id,email,phone,total_inr,placed_at,status", "placed_at", 1000); const customerMap=new Map<string,{email:string;phone:string;orders:number;spent:number;last:string}>(); for(const row of orders){const email=text(row.email);const current=customerMap.get(email)||{email,phone:text(row.phone),orders:0,spent:0,last:text(row.placed_at)};current.orders++;current.spent+=Number(row.total_inr||0);if(String(row.placed_at)>current.last)current.last=text(row.placed_at);customerMap.set(email,current)} const customers=[...customerMap.values()].sort((a,b)=>b.spent-a.spent);
    return <><Head title="Customers"/><Kpis items={[["Customers",customers.length],["Repeat",customers.filter(c=>c.orders>1).length],["Orders",orders.length],["Lifetime revenue",money(customers.reduce((s,c)=>s+c.spent,0))]]}/><Panel title="Customer directory">{customers.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Customer</th><th>Phone</th><th>Orders</th><th>Lifetime value</th><th>Last order</th></tr></thead><tbody>{customers.map(customer=><tr key={customer.email}><td><b>{customer.email}</b></td><td>{customer.phone}</td><td>{customer.orders}</td><td>{money(customer.spent)}</td><td>{date(customer.last)}</td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  if (module === "login-activity") {
    const activity = await rows("audit_logs", "id,actor,action,entity_type,metadata,created_at", "created_at", 300); const sessions=activity.filter(row=>String(row.action).startsWith("session."));
    return <><Head title="Login Activity"/><Kpis items={[["Sessions logged",sessions.length],["Logins",sessions.filter(r=>r.action==="session.login").length],["Logouts",sessions.filter(r=>r.action==="session.logout").length],["All admin actions",activity.length]]}/><Panel title="Security activity">{activity.length?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Action</th><th>Actor</th><th>Record</th><th>Date</th></tr></thead><tbody>{activity.map(row=><tr key={text(row.id)}><td><b>{text(row.action)}</b></td><td>{text(row.actor)}</td><td>{text(row.entity_type)}<small className="admin-row-sub">{text(row.entity_id)}</small></td><td>{date(row.created_at)}</td></tr>)}</tbody></table></div>:<Empty/>}</Panel></>;
  }

  const exports = [["Products","products"],["Inventory","inventory"],["Orders","orders"],["Customers","customers"],["Reviews","reviews"],["Coupons","coupons"],["Newsletter","newsletter"],["Analytics events","analytics"],["Audit log","audit"]];
  return <><Head title="Data Export"/><Kpis items={[["Export sets",exports.length],["Format","CSV"],["Access","Admin only"],["Generated","On demand"]]}/><Panel title="Download data"><div className="admin-media-grid">{exports.map(([label,type])=><a className="admin-card" href={`/api/admin/export/${type}`} key={type}><span>{label}</span><strong style={{fontSize:22}}>Download CSV ↓</strong></a>)}</div></Panel></>;
}
