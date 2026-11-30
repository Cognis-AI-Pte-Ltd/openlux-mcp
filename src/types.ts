// Shapes of the public OpenLux HTTP API, limited to the fields this server reads.

/** One model entry of GET /api/pricing_new. */
export interface PricingItem {
  model_name: string;
  /** 0 = per token, 1 = per call, 2 = per pixel, 3 = by video size, 4 = other special billing. */
  quota_type: number;
  model_ratio?: number;
  model_price?: number;
  completion_ratio?: number;
  cache_ratio?: number;
  cache_creation_ratio?: number;
  cache_creation_5m_ratio?: number;
  cache_creation_1h_ratio?: number;
  /** Route names the model is sold on. Used for price maths only, never shown to users. */
  enable_groups?: string[];
  supported_endpoint_types?: string[];
  vendor_id?: number;
  model_type?: string;
  tags?: string;
  description?: string;
  translations?: Record<string, { description?: string } | undefined>;
}

export interface PricingVendor {
  id: number;
  name: string;
}

/** GET /api/pricing_new — public, no key needed. */
export interface PricingResponse {
  success?: boolean;
  message?: string;
  data: PricingItem[];
  group_ratio?: Record<string, number>;
  group_model_ratio?: Record<string, Record<string, number>>;
  vendors?: PricingVendor[];
}

/** One entry of GET /v1/models (OpenAI format). */
export interface ApiModel {
  id: string;
  owned_by?: string;
  supported_endpoint_types?: string[];
  model_type?: string;
  description?: string;
}

/** data of GET /api/usage/token/. Amounts are quota units, not dollars. */
export interface TokenUsage {
  name?: string;
  total_granted: number;
  total_used: number;
  total_available: number;
  unlimited_quota: boolean;
  /** Unix seconds; 0 means the key never expires. */
  expires_at: number;
  model_limits_enabled?: boolean;
  model_limits?: Record<string, boolean>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
  stream: false;
}

export interface ChatCompletionResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    finish_reason?: string | null;
    message?: {
      role?: string;
      content?: string | Array<{ type?: string; text?: string }> | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/** One entry of GET /api/log/token, limited to the fields this server reads. Everything else is dropped. */
export interface UsageLogItem {
  /** Unix seconds. */
  created_at: number;
  /** 2 = billed request, 5 = failed request, 6 = refund; other types are not request records. */
  type: number;
  model_name?: string;
  /** Quota units (500,000 = $1). */
  quota?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  /** Seconds. */
  use_time?: number;
  is_stream?: boolean;
  /** JSON string; only request_id and cache_tokens are read from it. */
  other?: string;
}

/** data of GET /api/log/token. */
export interface UsageLogPage {
  page?: number;
  page_size?: number;
  total?: number;
  items: UsageLogItem[];
}
