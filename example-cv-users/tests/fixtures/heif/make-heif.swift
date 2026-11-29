import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
let output=CommandLine.arguments[1]
let orientation=Int(CommandLine.arguments[2])!
let w=1200, h=800
let colors=CGColorSpace(name:CGColorSpace.displayP3)!
let canvas=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:0,space:colors,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
for (x,y,color) in [(0,400,[0.91,0.08,0.11,1.0]),(600,400,[0.08,0.83,0.19,1.0]),(0,0,[0.09,0.22,0.88,1.0]),(600,0,[0.91,0.72,0.09,1.0])] {
  canvas.setFillColor(CGColor(colorSpace:colors,components:color.map{CGFloat($0)})!)
  canvas.fill(CGRect(x:x,y:y,width:600,height:400))
}
let image=canvas.makeImage()!
let dest=CGImageDestinationCreateWithURL(URL(fileURLWithPath:output) as CFURL,UTType.heic.identifier as CFString,1,nil)!
CGImageDestinationAddImage(dest,image,[kCGImagePropertyOrientation:orientation,kCGImageDestinationLossyCompressionQuality:0.88] as CFDictionary)
precondition(CGImageDestinationFinalize(dest))
