import {NextRequest,NextResponse} from "next/server";
import {signOut} from "../../../../lib/auth";
import {publicOrigin} from "../../../../lib/site";
export const dynamic="force-dynamic";
export async function POST(req:NextRequest){await signOut();return NextResponse.redirect(new URL("/",publicOrigin(req.nextUrl.origin)),303)}
