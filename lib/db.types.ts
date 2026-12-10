// This file was auto-generated. Do not edit.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      agent_events: {
        Row: {
          agent_client: string | null
          business_id: string | null
          created_at: string
          id: number
          outcome: string
          tool: string
        }
        Insert: {
          agent_client?: string | null
          business_id?: string | null
          created_at?: string
          id?: never
          outcome: string
          tool: string
        }
        Update: {
          agent_client?: string | null
          business_id?: string | null
          created_at?: string
          id?: never
          outcome?: string
          tool?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_events_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          agent_client: string | null
          blocked_until: string
          business_id: string
          confirmation_code: string
          created_at: string
          customer_contact: string
          customer_name: string
          ends_at: string
          id: string
          notes: string | null
          request_id: string | null
          service_id: string
          source: string
          starts_at: string
          status: string
        }
        Insert: {
          agent_client?: string | null
          blocked_until: string
          business_id: string
          confirmation_code: string
          created_at?: string
          customer_contact: string
          customer_name: string
          ends_at: string
          id?: string
          notes?: string | null
          request_id?: string | null
          service_id: string
          source: string
          starts_at: string
          status: string
        }
        Update: {
          agent_client?: string | null
          blocked_until?: string
          business_id?: string
          confirmation_code?: string
          created_at?: string
          customer_contact?: string
          customer_name?: string
          ends_at?: string
          id?: string
          notes?: string | null
          request_id?: string | null
          service_id?: string
          source?: string
          starts_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      businesses: {
        Row: {
          address: string | null
          booking_mode: string
          buffer_min: number
          calendar_feed_on: boolean
          calendar_feed_version: number
          category: string
          city: string | null
          country: string | null
          created_at: string
          description: string | null
          email: string | null
          horizon_days: number
          id: string
          is_demo: boolean
          lat: number | null
          lead_time_min: number
          lng: number | null
          name: string
          owner_id: string
          phone: string | null
          postal_code: string | null
          published: boolean
          region: string | null
          slot_step_min: number
          slug: string
          timezone: string
          website: string | null
        }
        Insert: {
          address?: string | null
          booking_mode?: string
          buffer_min?: number
          calendar_feed_on?: boolean
          calendar_feed_version?: number
          category: string
          city?: string | null
          country?: string | null
          created_at?: string
          description?: string | null
          email?: string | null
          horizon_days?: number
          id?: string
          is_demo?: boolean
          lat?: number | null
          lead_time_min?: number
          lng?: number | null
          name: string
          owner_id?: string
          phone?: string | null
          postal_code?: string | null
          published?: boolean
          region?: string | null
          slot_step_min?: number
          slug: string
          timezone: string
          website?: string | null
        }
        Update: {
          address?: string | null
          booking_mode?: string
          buffer_min?: number
          calendar_feed_on?: boolean
          calendar_feed_version?: number
          category?: string
          city?: string | null
          country?: string | null
          created_at?: string
          description?: string | null
          email?: string | null
          horizon_days?: number
          id?: string
          is_demo?: boolean
          lat?: number | null
          lead_time_min?: number
          lng?: number | null
          name?: string
          owner_id?: string
          phone?: string | null
          postal_code?: string | null
          published?: boolean
          region?: string | null
          slot_step_min?: number
          slug?: string
          timezone?: string
          website?: string | null
        }
        Relationships: []
      }
      services: {
        Row: {
          active: boolean
          business_id: string
          created_at: string
          currency: string
          description: string | null
          duration_min: number
          id: string
          name: string
          price_cents: number | null
          sort_order: number
          tags: string[]
        }
        Insert: {
          active?: boolean
          business_id: string
          created_at?: string
          currency?: string
          description?: string | null
          duration_min: number
          id?: string
          name: string
          price_cents?: number | null
          sort_order?: number
          tags?: string[]
        }
        Update: {
          active?: boolean
          business_id?: string
          created_at?: string
          currency?: string
          description?: string | null
          duration_min?: number
          id?: string
          name?: string
          price_cents?: number | null
          sort_order?: number
          tags?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "services_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      time_off: {
        Row: {
          business_id: string
          ends_at: string
          id: number
          note: string | null
          starts_at: string
        }
        Insert: {
          business_id: string
          ends_at: string
          id?: never
          note?: string | null
          starts_at: string
        }
        Update: {
          business_id?: string
          ends_at?: string
          id?: never
          note?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_off_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      weekly_hours: {
        Row: {
          business_id: string
          closes: string
          id: number
          opens: string
          weekday: number
        }
        Insert: {
          business_id: string
          closes: string
          id?: never
          opens: string
          weekday: number
        }
        Update: {
          business_id?: string
          closes?: string
          id?: never
          opens?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "weekly_hours_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      assistant_stats: {
        Row: {
          agent_client: string | null
          availability_checks: number | null
          bookings: number | null
          business_id: string | null
          calls: number | null
          last_seen_at: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      book_slot: {
        Args: {
          p_agent_client?: string
          p_customer_contact: string
          p_customer_name: string
          p_notes?: string
          p_request_id?: string
          p_service_id: string
          p_slug: string
          p_source?: string
          p_starts_at: string
        }
        Returns: Json
      }
      is_valid_timezone: { Args: { tz: string }; Returns: boolean }
      new_confirmation_code: { Args: never; Returns: string }
      replace_weekly_hours: {
        Args: { p_business_id: string; p_hours: Json }
        Returns: {
          business_id: string
          closes: string
          id: number
          opens: string
          weekday: number
        }[]
        SetofOptions: {
          from: "*"
          to: "weekly_hours"
          isOneToOne: false
          isSetofReturn: true
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalAmplify">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
