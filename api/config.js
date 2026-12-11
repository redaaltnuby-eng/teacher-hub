// Vercel Serverless Function: GET /api/config
// يزوّد المتصفح بإعدادات Supabase العامة (URL و Anon Key) من متغيرات البيئة على Vercel

module.exports = function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  return res.status(200).json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || ''
  });
};
