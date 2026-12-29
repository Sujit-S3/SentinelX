package com.surya.sentinelx.viewer;
class ApiPolicyTest {
 public static void main(String[] a){
 c(ApiPolicy.BASE.startsWith("https://"));
 c(ApiPolicy.allows("POST","/api/auth/login"));c(ApiPolicy.allows("POST","/api/auth/logout"));
 c(ApiPolicy.allows("GET","/api/dashboard/summary"));c(!ApiPolicy.allows("POST","/api/events"));
 c(!ApiPolicy.allows("PATCH","/api/alerts/1"));c(!ApiPolicy.allows("GET","https://evil.invalid"));
 c(!ApiPolicy.allows("GET","/api/dashboard/summary?redirect=x"));c(ApiPolicy.role("VIEWER"));c(!ApiPolicy.role("guest"));
 c(ApiPolicy.refreshPair("refreshToken=synthetic-fixture; Secure; HttpOnly").equals("refreshToken=synthetic-fixture"));
 c(ApiPolicy.refreshPair("other=secret").isEmpty());
 System.out.println("12 policy/fixture checks passed");
 }static void c(boolean v){if(!v)throw new AssertionError();}
}