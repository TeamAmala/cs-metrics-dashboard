import { describe, expect, it } from "vitest";
import { normalizeReason } from "@/lib/sync/reason-normalizer";

describe("normalizeReason", () => {
  it("routes blank and unknown reasons to Uncategorised", () => {
    expect(normalizeReason(null)).toBe("Uncategorised");
    expect(normalizeReason("")).toBe("Uncategorised");
    expect(normalizeReason("   ")).toBe("Uncategorised");
    expect(normalizeReason("other")).toBe("Uncategorised");
    expect(normalizeReason("general")).toBe("Uncategorised");
    expect(normalizeReason("customer request")).toBe("Uncategorised");
  });

  it("maps processor dispute codes without guessing", () => {
    expect(normalizeReason(null, "PRODUCT_NOT_RECEIVED")).toBe("Product Not Received");
    expect(normalizeReason(null, "MERCHANDISE_OR_SERVICE_NOT_RECEIVED")).toBe(
      "Product Not Received",
    );
    expect(normalizeReason(null, "FRAUDULENT")).toBe("Fraud / Unrecognized");
    expect(normalizeReason(null, "UNAUTHORISED")).toBe("Fraud / Unrecognized");
    expect(normalizeReason(null, "DUPLICATE")).toBe("Duplicate / Processing Error");
    expect(normalizeReason(null, "CREDIT_NOT_PROCESSED")).toBe(
      "Duplicate / Processing Error",
    );
    expect(normalizeReason(null, "SUBSCRIPTION_CANCELED")).toBe("Subscription Issues");
    expect(normalizeReason(null, "PRODUCT_UNACCEPTABLE")).toBe("Defective or Damaged");
  });

  it("maps free-text refund and cancellation notes", () => {
    expect(normalizeReason("Package never arrived")).toBe("Product Not Received");
    expect(normalizeReason("Shipping delay")).toBe("Delay-Related");
    expect(normalizeReason("Wrong item sent")).toBe("Fulfillment Issues");
    expect(normalizeReason("Bottle arrived damaged")).toBe("Defective or Damaged");
    expect(normalizeReason("Not satisfied with the product(s) quality")).toBe(
      "Not Satisfied",
    );
    expect(normalizeReason("No longer need this")).toBe("Unwanted");
    expect(normalizeReason("Please cancel my subscription")).toBe("Subscription Issues");
    expect(normalizeReason("Checkout error on the website")).toBe("Tech/System Issues");
    expect(normalizeReason("Poor service from customer service")).toBe(
      "Order/Support Experience",
    );
    expect(normalizeReason("Ethoca alert")).toBe("External Triggers");
    expect(normalizeReason("Unauthorized charge")).toBe("Fraud / Unrecognized");
    expect(normalizeReason("Charged twice")).toBe("Duplicate / Processing Error");
  });
});
