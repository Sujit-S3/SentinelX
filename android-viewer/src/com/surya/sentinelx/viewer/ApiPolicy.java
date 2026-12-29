package com.surya.sentinelx.viewer;
final class ApiPolicy {
 static final String BASE="https://sentinelx-8vjh.onrender.com";
 static boolean allows(String method,String path){
  return ("POST".equals(method)&&("/api/auth/login".equals(path)||"/api/auth/logout".equals(path)))||("GET".equals(method)&&("/api/dashboard/summary".equals(path)||"/api/dashboard/severity-distribution".equals(path)));
 }
 static boolean role(String r){return "VIEWER".equals(r)||"ANALYST".equals(r)||"ADMIN".equals(r);}
 static String refreshPair(String header){if(header==null||!header.startsWith("refreshToken="))return "";String p=header.split(";",2)[0];return p.matches("refreshToken=[A-Za-z0-9_%+./=-]{1,4096}")?p:"";}
}